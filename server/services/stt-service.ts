import { allowsKeylessConnection } from 'mrcap-llm'
import { TARGET_LANGUAGE_META } from '../../shared/types.js'
import { loadSTTConfig } from '../llm/config-factory.js'
import { DEFAULT_DATA_DIR, readRawSettings } from '../storage/json-store.js'
import { isDeepSeekEndpoint } from './tts-service.js'

/**
 * 确定性 STT 语音识别服务
 * 协议自动适配：
 * - DeepSeek（baseUrl 含 deepseek.com）：POST /tools/asr（仅传 file 字段，需 16-bit PCM WAV 或 Ogg Opus）
 * - OpenAI 兼容：POST /audio/transcriptions（file + model + language）
 */

export async function transcribeAudio(
  input: { buffer: Buffer; mimeType: string; fileName?: string },
  dataDir: string = DEFAULT_DATA_DIR,
): Promise<{ text: string }> {
  if (!input.buffer || input.buffer.byteLength === 0) {
    throw new Error('未检测到有效录音内容')
  }

  const [config, settings] = await Promise.all([loadSTTConfig(dataDir), readRawSettings(dataDir)])
  const sttLang = TARGET_LANGUAGE_META[settings.targetLanguage].sttCode
  if (!config.apiKey && !allowsKeylessConnection({ baseUrl: config.baseUrl })) {
    throw new Error('请先在设置中配置 STT 语音识别 API Key（或复用主模型 API Key）')
  }

  const useDeepSeek = isDeepSeekEndpoint(config.baseUrl)
  const form = new FormData()
  const isWav = input.mimeType.includes('wav') || (input.fileName ?? '').endsWith('.wav')
  const fileName = isWav ? 'speech.wav' : input.fileName || 'speech.webm'
  const blob = new Blob([new Uint8Array(input.buffer)], {
    type: isWav ? 'audio/wav' : input.mimeType || 'audio/webm',
  })
  form.append('file', blob, fileName)

  if (!useDeepSeek) {
    form.append('model', config.model)
    form.append('language', sttLang)
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), config.timeoutMs)
  try {
    const headers: Record<string, string> = {}
    if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`

    const endpoint = useDeepSeek
      ? `${config.baseUrl}/tools/asr`
      : `${config.baseUrl}/audio/transcriptions`

    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: form,
      signal: controller.signal,
    })

    if (!res.ok) {
      throw new Error(`STT 语音识别服务返回异常（HTTP ${res.status}）`)
    }

    const payload = (await res.json()) as { text?: string }
    const text = payload.text?.trim() ?? ''
    if (!text) {
      throw new Error('未能识别出清晰语音，请靠近麦克风再试一次')
    }
    return { text }
  } finally {
    clearTimeout(timer)
  }
}
