import { createServer } from 'node:http'
import { once } from 'node:events'
import { chatComplete, chatCompleteJson } from '../server/llm/client'
import { z } from 'zod'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it } from 'vitest'
import { appendUsage, readUsage, summarizeUsage } from '../server/services/usage-ledger'
import { estimate } from '../src/components/UsagePanel'
import { trackSpeechUsage } from 'mrcap-llm'

it('语音失败后重试分开入账，账本异常不吞掉原始结果', async () => {
  const config = { baseUrl: 'https://api.openai.com', model: '  ' }
  const input = { kind: 'stt' as const, bytes: 99 }
  const rows: unknown[] = []
  const write = async (event: unknown) => { rows.push(event) }
  await expect(trackSpeechUsage(config, input, { onUsage: write }, async () => { throw Error('private') })).rejects.toThrow('private')
  await trackSpeechUsage(config, input, { onUsage: write }, async () => 'ok')
  expect(rows).toMatchObject([{ ok: false, model: 'whisper-1' }, { ok: true, vendor: 'OpenAI' }])
  expect(JSON.stringify(rows)).not.toContain('private')
  await expect(trackSpeechUsage(config, input, { onUsage: async () => { throw Error() } }, async () => 'ok')).resolves.toBe('ok')
})

it('并发写入、隔离目录、缺失用量与损坏保护', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ledger-'))
  const file = join(dir, 'usage.json')
  try {
    const report = {
      provider: 'openai' as const, model: 'test', ok: true, durationMs: 100,
      failoverUsed: false, prompt: 'private-content',
      usage: { promptTokens: 10, completionTokens: 2, cacheReadTokens: 4 },
    }
    await Promise.all(Array.from({ length: 12 }, (_, i) => appendUsage({ ...report, caller: String(i) }, dir)))
    await appendUsage({ ...report, usage: null, ok: false }, dir)
    expect(await summarizeUsage(dir)).toMatchObject({ requests: 13, failures: 1, promptTokens: 120, completionTokens: 24 })
    expect(await readFile(file, 'utf8')).not.toContain('private-content')
    const rows = await readUsage(dir)
    expect(estimate(rows[0], ['1','2','0.5',''])).toBeCloseTo(0.000012, 9)
    expect(estimate(rows[0], ['1','2','',''])).toBeNull()
    expect(estimate(rows[12], ['1','2','3','4'])).toBeNull()
    await writeFile(file, '{}')
    await expect(appendUsage(report, dir)).rejects.toThrow()
    expect(await readFile(file, 'utf8')).toBe('{}')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

it('文本和结构化调用在指定目录按来源计量，缺失 usage 不伪造零值', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'model-'))
  const server = createServer((_req, res) => {
    const frame = { choices: [{ delta: { content: '{"ok":true}' } }] }
    res.end('data: ' + JSON.stringify(frame) + '\n\ndata: [DONE]\n\n')
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error()
    const options = {
      dataDir: dir,
      config: {
        baseUrl: 'http://127.0.0.1:' + address.port + '/v1', apiKey: '',
        provider: 'openai' as const, model: 'test', disableThinking: true, timeoutMs: 3000,
      },
      messages: [{ role: 'user' as const, content: 'test' }],
    }
    await chatComplete({ ...options, caller: '卡片答疑' })
    await chatCompleteJson({ ...options, caller: '记一句' }, z.object({ ok: z.boolean() }))
    expect((await readUsage(dir)).map(r => [r.caller, r.usage])).toEqual([['卡片答疑', null], ['记一句', null]])
  } finally {
    server.close()
    await rm(dir, { recursive: true, force: true })
  }
})
