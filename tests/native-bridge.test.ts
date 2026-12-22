import { afterEach, expect, it, vi } from 'vitest'
import { AppSettingsSchema } from '../shared/types'
import { nativeApi } from '../src/mobile/native-runtime'
import { idbAppendUsage, idbReadSettings, idbReadAudio, idbWriteAudio } from '../src/mobile/local-store'
import { CapacitorHttp } from '@capacitor/core'

vi.mock('../src/mobile/local-store', () => ({
  idbAppendUsage: vi.fn(), idbReadSettings: vi.fn(), idbReadAudio: vi.fn(), idbWriteAudio: vi.fn(),
}))
vi.mock('@capacitor/core', () => ({ CapacitorHttp: { post: vi.fn() } }))
afterEach(() => { vi.unstubAllGlobals(); vi.resetAllMocks() })

const settings = AppSettingsSchema.parse({
  llm: { baseUrl: 'https://example.org/proxy', provider: 'gemini', apiKey: crypto.randomUUID() },
  auxLlm: {}, tts: {}, stt: {}, targetLanguage: 'ja',
})

it('移动端完整响应与模型列表保留代理路径，凭据不进入 URL', async () => {
  vi.mocked(idbReadSettings).mockResolvedValue(settings)
  const request = vi.fn(async (_url: string, _init: RequestInit) => Response.json({
    candidates: [{ content: { parts: [{ text: 'OK' }] } }],
    models: [{ name: 'models/b' }, { name: 'models/a' }],
  }))
  vi.stubGlobal('fetch', request)
  await expect(nativeApi.testLlmConnection(settings)).resolves.toMatchObject({ ok: true })
  expect(await nativeApi.fetchLlmModels(settings)).toEqual({ models: ['a', 'b'] })
  expect(idbAppendUsage).not.toHaveBeenCalled()
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    settings.llm.baseUrl + '/models/' + settings.llm.model + ':generateContent',
    settings.llm.baseUrl + '/models',
  ])
  expect(new Headers(request.mock.calls[0][1].headers).get('x-goog-api-key')).toBe(settings.llm.apiKey)
})

it('原生桥使用二进制响应，保留离线缓存键与识别语言', async () => {
  vi.mocked(idbReadSettings).mockResolvedValue(settings)
  vi.mocked(CapacitorHttp.post).mockResolvedValue({
    status: 200, headers: {}, url: '', data: btoa('audio'),
  })
  const first = await nativeApi.synthesizeSpeech('hello')
  expect(first.cacheKey).toBe('v3|ja|hello|alloy|mp3')
  expect(CapacitorHttp.post).toHaveBeenCalledWith(expect.objectContaining({
    url: settings.llm.baseUrl + '/audio/speech', responseType: 'arraybuffer',
  }))
  expect(await vi.mocked(idbWriteAudio).mock.calls[0][1].text()).toBe('audio')
  expect((await nativeApi.synthesizeSpeech('hello')).cached).toBe(true)
  expect(CapacitorHttp.post).toHaveBeenCalledTimes(1)
  vi.mocked(idbReadAudio).mockResolvedValue(new Blob(['offline']))
  const cached = await nativeApi.synthesizeSpeech('offline')
  expect(cached.cached).toBe(true)
  for (const item of [first, cached]) URL.revokeObjectURL(item.audioUrl)
  const request = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ text: 'はい' }))
  vi.stubGlobal('fetch', request)
  expect(await nativeApi.transcribeAudio(new Blob(['wav']))).toEqual({ text: 'はい' })
  expect((request.mock.calls[0][1].body as FormData).get('language')).toBe('ja')
  expect(idbAppendUsage).toHaveBeenCalledTimes(2)
  expect(idbAppendUsage).toHaveBeenLastCalledWith(expect.objectContaining({ media: { kind: 'stt', bytes: 3 }, ok: true }))
})

it.each([
  ['https://api.deepseek.com', undefined],
  ['https://example.org/deepseek.com', 'deepseek'],
] as const)('安卓 DeepSeek 缓存与 WAV 传输保持兼容 %s', async (base, speechProtocol) => {
  const baseUrl = speechProtocol ? base + '/v1' : base
  vi.mocked(idbReadSettings).mockResolvedValue({
    ...settings, tts: { ...settings.tts, baseUrl, voice: 'tide', speechProtocol },
  })
  vi.mocked(CapacitorHttp.post).mockResolvedValue({
    status: 200, headers: {}, url: '', data: btoa('wave'),
  })
  const text = speechProtocol ? 'proxy' : 'test'
  const audio = await nativeApi.synthesizeSpeech(text)
  expect(audio.cacheKey).toBe(`v3|ja|${text}|tide|wav`)
  expect(CapacitorHttp.post).toHaveBeenCalledWith(expect.objectContaining({
    url: base + '/v1/tools/tts',
    data: { text, voice_id: 'tide', format: 'wav', filter_markdown: true },
  }))
  URL.revokeObjectURL(audio.audioUrl)
})
