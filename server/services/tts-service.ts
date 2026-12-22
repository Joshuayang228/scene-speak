import { mediaFetch } from '../llm/media-base.js'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { buildTtsCacheKey, isDeepSeekMediaEndpoint, synthesizeSpeech as requestSpeech } from 'mrcap-llm/media'
import { allowsKeylessConnection } from 'mrcap-llm'
import { loadTTSConfig } from '../llm/config-factory.js'
import { DEFAULT_DATA_DIR, resolveSafeDataPath } from '../storage/json-store.js'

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
  const useDeepSeek = isDeepSeekMediaEndpoint(config.baseUrl)
  const format: 'wav' | 'mp3' = useDeepSeek ? 'wav' : 'mp3'
  const effectiveVoice = useDeepSeek
    ? config.voice === 'tide'
      ? 'tide'
      : 'stella'
    : config.voice || 'alloy'

  const cacheKey = buildTtsCacheKey({
    text,
    model: useDeepSeek ? 'deepseek-tts' : config.model || 'tts-1',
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

  // 旧音频按 v2 键离线复用。中台若改变默认音色或格式，禁止把新音频写到旧键下。
  const audio = await requestSpeech(config, { text, voice: effectiveVoice, format, fetchImpl: mediaFetch(config.baseUrl) })
  if (audio.cacheKey !== cacheKey) throw new Error('配音缓存版本不匹配')

  await fs.mkdir(path.dirname(filePath), { recursive: true })
  // 同一句可能并发试听，每个请求独占临时文件，避免互相覆盖未完成的音频。
  const tmpPath = `${filePath}.${randomUUID()}.tmp`
  try {
    await fs.writeFile(tmpPath, audio.bytes)
    await fs.rename(tmpPath, filePath)
  } finally {
    await fs.rm(tmpPath, { force: true })
  }
  return { cacheKey, audioUrl: `/audio/${fileName}`, cached: false }
}
