import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { allowsKeylessConnection } from 'mrcap-llm'
import { loadTTSConfig } from '../llm/config-factory.js'
import { DEFAULT_DATA_DIR, resolveSafeDataPath } from '../storage/json-store.js'

/**
 * 确定性 TTS 配音与本地音频缓存服务（绝不绕道 Agent）
 * 协议自动适配：
 * - DeepSeek（baseUrl 含 deepseek.com）：POST /tools/tts，音色 stella/tide，返回 audio/wav
 * - OpenAI 兼容：POST /audio/speech，返回 audio/mp3
 * 语速调节由前端 HTMLAudioElement.playbackRate 完成，同一句只合成并缓存 1 份音频。
 */

export function isDeepSeekEndpoint(baseUrl: string): boolean {
  return baseUrl.toLowerCase().includes('deepseek.com')
}

/**
 * 修复流式 WAV 头部的 0xFFFFFFFF 占位长度（DeepSeek /v1/tools/tts 边合成边返回，
 * RIFF 大小与 data 块大小均为 0xFFFFFFFF，导致浏览器 <audio> 无法正常解码播放）。
 */
export function patchStreamingWavHeader(buffer: Buffer): Buffer {
  if (buffer.byteLength < 44) return buffer
  if (buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') {
    return buffer
  }
  const patched = Buffer.from(buffer)
  patched.writeUInt32LE(patched.byteLength - 8, 4)

  // 从第 12 字节开始顺序扫描定位 data chunk，兼容含额外 metadata chunk 的 WAV
  let offset = 12
  while (offset + 8 <= patched.byteLength) {
    const chunkId = patched.toString('ascii', offset, offset + 4)
    if (chunkId === 'data') {
      patched.writeUInt32LE(patched.byteLength - (offset + 8), offset + 4)
      break
    }
    const chunkSize = patched.readUInt32LE(offset + 4)
    if (chunkSize === 0xffffffff || offset + 8 + chunkSize > patched.byteLength) {
      break
    }
    offset += 8 + chunkSize + (chunkSize % 2)
  }
  return patched
}

export function buildTtsCacheKey(input: {
  text: string
  model: string
  voice: string
  format: 'wav' | 'mp3'
}): string {
  const normalized = `v2|${input.text.trim()}|${input.model}|${input.voice}|${input.format}`
  return createHash('sha256').update(normalized).digest('hex').slice(0, 24)
}

export interface SynthesizeSpeechResult {
  cacheKey: string
  audioUrl: string
  cached: boolean
}

export async function synthesizeSpeech(
  input: { text: string },
  dataDir: string = DEFAULT_DATA_DIR,
): Promise<SynthesizeSpeechResult> {
  const text = input.text.trim()
  if (!text) throw new Error('配音文本不能为空')

  const config = await loadTTSConfig(dataDir)
  const useDeepSeek = isDeepSeekEndpoint(config.baseUrl)
  const format: 'wav' | 'mp3' = useDeepSeek ? 'wav' : 'mp3'
  const effectiveVoice = useDeepSeek
    ? config.voice === 'tide'
      ? 'tide'
      : 'stella'
    : config.voice || 'alloy'

  const cacheKey = buildTtsCacheKey({
    text,
    model: useDeepSeek ? 'deepseek-tts' : config.model,
    voice: effectiveVoice,
    format,
  })
  const fileName = `${cacheKey}.${format}`
  const filePath = resolveSafeDataPath(dataDir, 'audio', fileName)

  try {
    await fs.access(filePath)
    return {
      cacheKey,
      audioUrl: `/audio/${fileName}`,
      cached: true,
    }
  } catch {
    // 缓存未命中，调用远端标准 TTS API
  }

  if (!config.apiKey && !allowsKeylessConnection({ baseUrl: config.baseUrl })) {
    throw new Error('请先在设置中配置 TTS 配音 API Key（或复用主模型 API Key）')
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), config.timeoutMs)
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`

    const endpoint = useDeepSeek ? `${config.baseUrl}/tools/tts` : `${config.baseUrl}/audio/speech`
    const body = useDeepSeek
      ? {
          text,
          voice_id: effectiveVoice,
          format: 'wav',
          filter_markdown: true,
        }
      : {
          model: config.model,
          voice: effectiveVoice,
          input: text,
          response_format: 'mp3',
        }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    })

    if (!res.ok) {
      throw new Error(`TTS 配音服务返回异常（HTTP ${res.status}）`)
    }

    const rawBuffer = Buffer.from(await res.arrayBuffer())
    if (rawBuffer.byteLength === 0) {
      throw new Error('TTS 配音服务返回空音频')
    }
    const buffer = format === 'wav' ? patchStreamingWavHeader(rawBuffer) : rawBuffer

    await fs.mkdir(path.dirname(filePath), { recursive: true })
    const tmpPath = `${filePath}.tmp`
    await fs.writeFile(tmpPath, buffer)
    await fs.rename(tmpPath, filePath)

    return {
      cacheKey,
      audioUrl: `/audio/${fileName}`,
      cached: false,
    }
  } finally {
    clearTimeout(timer)
  }
}
