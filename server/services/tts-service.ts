import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { buildTtsCacheKey, synthesizeSpeech as requestSpeech } from 'mrcap-llm/media'
import { allowsKeylessConnection, buildSpeechRequest } from 'mrcap-llm'
import { loadTTSConfig } from '../llm/config-factory.js'
import { trackSpeech } from '../../shared/usage.js'
import { observeUsage } from './usage-ledger.js'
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

  const config = { ...await loadTTSConfig(dataDir), exactBaseUrl: true }
  const { model, voice, format } = buildSpeechRequest(config, text)
  const cacheKey = buildTtsCacheKey({ text, model, voice, format })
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
  const audio = await trackSpeech(config, { kind: 'tts', characters: Array.from(text).length },
    observeUsage(dataDir), () => requestSpeech(config, { text }))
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
