import { expect, test } from '@playwright/test'

test('模拟安卓桥，本机账本跨刷新保留且不请求 Web 账本', async ({ page, baseURL }, { project }) => {
  test.skip(project.name !== 'touch')
  await page.addInitScript(() => Object.assign(window, { androidBridge: {} }))
  const unexpected: string[] = []
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.href === 'https://api.openai.com/v1/chat/completions') {
      return route.fulfill({ json: {
        choices: [{ message: { content: JSON.stringify({ scenarioId: 'sc-social-bump-into', reason: '通勤时打招呼' }) } }],
        usage: { prompt_tokens: 12, completion_tokens: 5 },
      } })
    }
    if (url.origin === baseURL && !url.pathname.startsWith('/api/')) return route.continue()
    unexpected.push(url.pathname)
    return route.abort()
  })
  await page.goto('/')
  await expect(page.getByText(/推荐场景：/)).toBeVisible()
  // 仅在隔离浏览器内写入临时配置，验证应用真实的 IndexedDB 读写和协议调用。
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('scenario-english-local-db')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('kv', 'readwrite')
      tx.objectStore('kv').put({
        llm: { baseUrl: 'https://api.openai.com', provider: 'openai', apiKey: crypto.randomUUID() },
        auxLlm: {}, stt: {}, tts: {},
      }, 'settings')
      tx.oncomplete = () => { db.close(); resolve() }
      tx.onabort = () => reject(tx.error)
    }
  }))
  for (const count of [1, 2]) {
    await page.reload()
    await expect(page.getByText(/通勤时打招呼/)).toBeVisible()
    await page.getByLabel('展开目录').click()
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await expect(page.getByText(`输入 ${12 * count}（含缓存 0） · 输出 ${5 * count}`)).toBeVisible()
  }
  expect(unexpected).toEqual([])
})
