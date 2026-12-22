import { allowsKeylessConnection } from 'mrcap-llm'
import { TARGET_LANGUAGE_META } from '../../shared/types.js'
import { loadSTTConfig } from '../llm/config-factory.js'
import { trackSpeech } from '../../shared/usage.js'
import { observeUsage } from './usage-ledger.js'
import { DEFAULT_DATA_DIR, readRawSettings } from '../storage/json-store.js'
import { transcribeAudio as requestTranscript } from 'mrcap-llm/media'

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

  return trackSpeech(config, { kind: 'stt', bytes: input.buffer.byteLength }, observeUsage(dataDir),
    () => requestTranscript({ ...config, exactBaseUrl: true }, {
      bytes: input.buffer,
      mimeType: input.mimeType,
      fileName: input.fileName,
      language: sttLang,
    }))
}
