import { afterEach, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { synthesizeSpeech } from '../server/services/tts-service.js'
import { transcribeAudio } from '../server/services/stt-service.js'
import { readRawSettings } from '../server/storage/json-store.js'
import { readUsage } from '../server/services/usage-ledger.js'

afterEach(() => vi.unstubAllGlobals())

it.each([
  [false, 'http://127.0.0.1:1/proxy', undefined],
  [true, 'https://api.deepseek.com/v1', undefined],
  [true, 'https://example.org/deepseek.com/v1', 'deepseek'],
  [false, 'https://api.deepseek.com/v1', 'openai'],
] as const)('语音中台协议与缓存回读，DeepSeek=%s %s %s', async (deep, baseUrl, speechProtocol) => {
  const dir = await mkdtemp(join(tmpdir(), 'media-'))
  try {
    const config = { baseUrl, speechProtocol, apiKey: crypto.randomUUID(), voice: 'alloy' }
    await writeFile(join(dir, 'settings.json'), JSON.stringify({
      targetLanguage: 'ja', llm: {}, auxLlm: {}, tts: config, stt: config,
    }))
    const wav = new Uint8Array(100)
    const header = new DataView(wav.buffer)
    wav.set(Buffer.from('RIFF'))
    wav.set(Buffer.from('WAVEfmt '), 8)
    header.setUint32(16, 16, true)
    wav.set(Buffer.from('data'), 36)
    header.setUint32(4, 0xffffffff, true)
    header.setUint32(40, 0xffffffff, true)
    const request = vi.fn(async (_url: string, init: RequestInit) =>
      init.body instanceof FormData ? Response.json({ text: ' こんにちは ' }) : new Response(deep ? wav : 'audio'))
    vi.stubGlobal('fetch', request)
    const speech = await synthesizeSpeech({ text: ' hello ' }, dir)
    expect(speech.audioUrl).toMatch(deep ? /\.wav$/ : /\.mp3$/)
    // 历史 v2 文件名固定为迁移前的值，防止读写端一起改键而测试仍然通过。
    expect(speech.cacheKey).toBe(deep ? 'ba04a1e8843660656c6858d6' : 'c69a94213f9406a01e5eb04a')
    const stored = await readFile(join(dir, speech.audioUrl))
    if (deep) {
      expect(stored.readUInt32LE(4)).toBe(92)
      expect(stored.readUInt32LE(40)).toBe(56)
    } else expect(stored.toString()).toBe('audio')
    expect(await synthesizeSpeech({ text: 'hello' }, dir)).toEqual({ ...speech, cached: true })
    expect(await transcribeAudio({ buffer: Buffer.from('wav'), mimeType: 'audio/wav' }, dir))
      .toEqual({ text: 'こんにちは' })
    expect(request.mock.calls.map(([url]) => url)).toEqual(deep
      ? [baseUrl + '/tools/tts', baseUrl + '/tools/asr']
      : [baseUrl + '/audio/speech', baseUrl + '/audio/transcriptions'])
    const form = request.mock.calls[1][1].body as FormData
    expect(form.get('language')).toBe(deep ? null : 'ja')
    expect(form.get('model')).toBe(deep ? null : 'whisper-1')
    const rows = await readUsage(dir)
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({ vendor: baseUrl.startsWith('https://api.deepseek.com') ? 'DeepSeek' : '自定义服务',
      provider: deep ? 'deepseek' : 'openai', media: { kind: 'tts', characters: 5 }, usage: null, ok: true })
    expect(rows[1]).toMatchObject({ media: { kind: 'stt', bytes: 3 }, usage: null, ok: true })
    for (const value of [baseUrl, config.apiKey, 'hello', 'こんにちは']) expect(JSON.stringify(rows)).not.toContain(value)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

it('设置缺失才回退，损坏文件保持原样', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'settings-'))
  try {
    expect((await readRawSettings(dir)).targetLanguage).toBe('en')
    const file = join(dir, 'settings.json')
    await writeFile(file, '{')
    await expect(readRawSettings(dir)).rejects.toThrow()
    expect(await readFile(file, 'utf8')).toBe('{')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
