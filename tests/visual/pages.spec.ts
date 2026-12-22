import { expect, test } from '@playwright/test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import map from '../../data/scenario_map.json' with { type: 'json' }
import { AppSettingsSchema, GeneratedExpressionDraftSchema } from '../../shared/types'
import { addExpressionsBatch, ensureScenarioPath, getTree } from '../../server/services/tree-service'
import { projectIntentGroups, projectLogicGroups } from '../../server/services/projection-service'

async function sampleTree() {
  const dir = await mkdtemp(join(tmpdir(), 'scene-visual-'))
  try {
    const { scenarioNode } = await ensureScenarioPath({ parentName: '餐饮', scenarioName: '点咖啡' }, dir)
    await addExpressionsBatch(scenarioNode.id, [GeneratedExpressionDraftSchema.parse({
      situation: '点一杯冰美式',
      primaryText: 'Can I get an iced Americano?',
      variants: [{ text: 'An iced Americano, please.', toneHint: '更简洁' }],
      intent: { category: '提出请求', trigger: '点单' },
      structure: {
        englishNote: 'A polite way to order a drink.',
        logicItems: [{ polarity: 'diff', tag: '退一步表客气', abstractLogic: '退一步表客气' }],
        forwardChunks: [{ chunk: 'Can I get', role: '提出请求' }, { chunk: 'an iced Americano?', role: '饮品' }],
        socialTip: '在咖啡店点单时使用。',
      },
    })], dir)
    await ensureScenarioPath({ parentName: '餐饮', scenarioName: '点甜品' }, dir)
    const tree = await getTree(dir)
    return { tree, intents: projectIntentGroups(tree), logicGroups: projectLogicGroups(tree) }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('首页、设置、地图、场景与语音对练', async ({ page, baseURL }, { project }) => {
  const category = map.categories[0]
  const responses: Record<string, unknown> = {
    '/api/tree': await sampleTree(),
    '/api/scenario-map': map,
    '/api/settings': {
      settings: AppSettingsSchema.parse({ llm: {}, auxLlm: {}, tts: {}, stt: {} }),
      hasKeys: { llm: true, auxLlm: false, tts: false, stt: false },
    },
    '/api/recommendation': { recommendation: {
      scenario: { ...category.scenarios[0], categoryName: category.name },
      reason: '平时经常会遇到的场合，顺手收进目录', source: 'heuristic',
    } },
    '/api/usage/records': [],
    '/api/coach/reply': { reply: 'What can I get for you?', turnIndex: 1, suggestedEnd: false },
  }
  // Vite 预览可能继承开发代理。只放行本站静态文件，禁止请求本地后端及外部服务。
  await page.route('**/*', route => {
    const { origin, pathname } = new URL(route.request().url())
    if (origin !== baseURL) return route.abort()
    if (pathname in responses) return route.fulfill({ json: responses[pathname] })
    return pathname.startsWith('/api/') ? route.abort() : route.continue()
  })
  await page.clock.setFixedTime(new Date('2026-01-01T20:00:00+08:00'))
  await page.addInitScript(() => { window.speechSynthesis.speak = () => {} })
  await page.goto('/')
  const text = (name: string) => page.getByText(name, { exact: true }).filter({ visible: true }).first()
  const dialog = page.getByRole('dialog')
  const sidebar = async () => {
    if (project.name !== 'desktop') await page.getByLabel('展开目录').click()
  }
  const snap = async (name: string, action?: string) => {
    if (action && project.name === 'touch') {
      // 视觉按钮比触区小，用真实命中测试捕捉伪元素被裁切或覆盖。
      const button = page.getByRole('button', { name: action, exact: true })
      await expect(button).toBeVisible()
      await expect.poll(() => button.evaluate(el => {
        const r = el.getBoundingClientRect()
        return [-21.5, 21.5].every(dy => el.contains(document.elementFromPoint(
          r.x + r.width / 2, r.y + r.height / 2 + dy,
        )))
      })).toBe(true)
    }
    await expect(page).toHaveScreenshot(name + '.png')
  }

  await expect(page.getByText(/推荐场景：/)).toBeVisible()
  await snap('home')
  await text('记 1 句').click()
  await snap('note')
  await text('开新场景').click()
  await sidebar()
  const search = page.getByPlaceholder('搜索表达...').filter({ visible: true })
  await expect(search).toBeVisible()
  if (project.name !== 'desktop') await snap('sidebar')
  await search.fill('iced')
  await expect(page.getByText(/Americano/).filter({ visible: true }).first()).toBeVisible()
  await snap('search')
  await search.clear()
  await text('设置').click()
  await expect(dialog).toBeVisible()
  await snap('settings')
  const picker = dialog.getByRole('group', { name: '界面主题' })
  const choices = picker.getByRole('button')
  await expect(choices).toHaveCount(4)
  expect(await choices.evaluateAll(items => items.every(el => {
    const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()
    if (!text) return false
    const label = document.createRange()
    label.selectNodeContents(text)
    return el.scrollWidth <= el.clientWidth && label.getClientRects().length === 1
      && (!matchMedia('(pointer: coarse)').matches || el.getBoundingClientRect().height >= 44)
  }))).toBe(true)
  await picker.getByRole('button', { name: '曜石' }).press('Enter')
  await expect(picker.getByRole('button', { pressed: true })).toHaveText('曜石')
  await picker.getByRole('button', { name: '瓷青' }).click()
  await expect(picker.getByRole('button', { pressed: true })).toHaveText('瓷青')
  const common = { timestamp: '2026-01-01T11:59:00Z', vendor: 'DeepSeek', durationMs: 12, ok: true, failoverUsed: false }
  responses['/api/usage/records'] = [
    { ...common, caller: '场景生成', model: 'demo', provider: 'openai', usage: { promptTokens: 10, completionTokens: 5 } },
    { ...common, caller: '语音配音', model: 'deepseek-tts', provider: 'deepseek', media: { kind: 'tts', characters: 42 }, usage: null },
    { ...common, caller: '语音识别', model: 'DeepSeek ASR', provider: 'deepseek', media: { kind: 'stt', bytes: 300 }, usage: null },
  ]
  await page.evaluate(() => localStorage.setItem('usage-rates-v1:openai / demo', JSON.stringify(['1','2','',''])))
  await dialog.getByRole('button', { name: '刷新', exact: true }).click()
  await expect(dialog.getByText('配音 1 次 · 提交 42 字符')).toBeVisible()
  await expect(dialog.getByText('识别 1 次 · 提交 300 字节')).toBeVisible()
  await expect(dialog.getByText(/文本预估 ¥0.000020 · 覆盖 1\/1 次/)).toBeVisible()
  await expect(dialog.getByText(/沿用旧版协议单价/)).toBeVisible()
  await dialog.getByText(/最近调用/).click()
  await expect(dialog.getByText(/DeepSeek \/ demo · openai 协议 · 12 ms/)).toBeVisible()
  await expect(dialog.getByText(/次文本调用未返回用量/)).toHaveCount(0)
  responses['/api/usage/records'] = []
  await dialog.getByText('取消', { exact: true }).click()
  await text('参考地图').click()
  await expect(dialog).toBeVisible()
  await snap('map')
  await dialog.locator('section').last().locator('button:enabled').first().click()
  await expect(dialog.getByRole('button', { name: '加入并生成' })).toBeEnabled()
  await snap('map-end', '加入并生成（1）')
  await dialog.getByLabel('关闭').click()
  await sidebar()
  await text('餐饮').click()
  await text('点咖啡').click()
  await expect(text('Can I get an iced Americano?')).toBeVisible()
  await snap('card')
  await text('语音对练').click()
  await snap('start', '开始纯语音对练')
  await text('开始纯语音对练').click()
  await expect(text('What can I get for you?')).toBeVisible()
  await dialog.getByText(/卡壳了/).click()
  await snap('coach', '点击开口说')
  await dialog.getByLabel('关闭').click()
  await sidebar()
  await text('点甜品').click()
  await expect(text('当前场景暂无表达')).toBeVisible()
  await snap('empty', '回到首页')
  await text('回到首页').click()
  await expect(text('参考地图')).toBeVisible()
})
