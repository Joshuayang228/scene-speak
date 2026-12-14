import type { AppSettings, LLMProvider } from '../../shared/types.js'
import { DEFAULT_DATA_DIR, readRawSettings } from '../storage/json-store.js'

/**
 * 外部服务唯一配置工厂（参考 ../my-agent/electron/main/llm/aux-config.ts）
 * 背景与约束：所有 LLM / TTS / STT 调用必须经本工厂装配，严禁在业务层或 Agent 中手拼
 * apiKey / baseUrl / model；辅助推荐调用自动附加 disableThinking 策略以降低延迟。
 */

export interface ResolvedLLMConfig {
  provider: Exclude<LLMProvider, 'auto'>
  baseUrl: string
  apiKey: string
  model: string
  disableThinking: boolean
  timeoutMs: number
}

export interface ResolvedTTSConfig {
  baseUrl: string
  apiKey: string
  model: string
  voice: string
  timeoutMs: number
}

export interface ResolvedSTTConfig {
  baseUrl: string
  apiKey: string
  model: string
  timeoutMs: number
}

export function detectProviderFromBaseUrl(
  baseUrl: string,
  explicit: LLMProvider = 'auto',
): Exclude<LLMProvider, 'auto'> {
  if (explicit !== 'auto') return explicit
  const lower = baseUrl.toLowerCase()
  if (lower.includes('anthropic.com')) return 'anthropic'
  if (lower.includes('generativelanguage.googleapis.com')) return 'gemini'
  return 'openai'
}

function cleanUrl(url: string, fallback: string): string {
  const trimmed = url.trim() || fallback
  return trimmed.replace(/\/+$/, '')
}

export function resolvePrimaryLLMConfig(
  settings: AppSettings,
  env: NodeJS.ProcessEnv = process.env,
): ResolvedLLMConfig {
  const baseUrl = cleanUrl(
    settings.llm.baseUrl || env.LLM_BASE_URL || '',
    'https://api.openai.com/v1',
  )
  const apiKey = (settings.llm.apiKey || env.LLM_API_KEY || '').trim()
  const model = (settings.llm.model || env.LLM_MODEL || 'gpt-4o-mini').trim()
  const explicit =
    settings.llm.provider !== 'auto'
      ? settings.llm.provider
      : ((env.LLM_PROVIDER as LLMProvider | undefined) ?? 'auto')

  return {
    provider: detectProviderFromBaseUrl(baseUrl, explicit),
    baseUrl,
    apiKey,
    model,
    // 口语生成、随手记与纯语音对练均追求低延迟即时响应，默认关闭 thinking 模式
    disableThinking: true,
    timeoutMs: 45_000,
  }
}

export function resolveAuxLLMConfig(
  settings: AppSettings,
  env: NodeJS.ProcessEnv = process.env,
): ResolvedLLMConfig {
  const primary = resolvePrimaryLLMConfig(settings, env)
  const useCustomAux =
    settings.auxLlm.enabled && Boolean(settings.auxLlm.model.trim() || settings.auxLlm.baseUrl.trim())
  const hasEnvAux = Boolean(env.AUX_LLM_MODEL?.trim() || env.AUX_LLM_BASE_URL?.trim())

  if (!useCustomAux && !hasEnvAux) {
    return {
      ...primary,
      disableThinking: true,
      timeoutMs: 25_000,
    }
  }

  const baseUrl = cleanUrl(
    (useCustomAux ? settings.auxLlm.baseUrl : env.AUX_LLM_BASE_URL) || primary.baseUrl,
    primary.baseUrl,
  )
  const apiKey = (
    (useCustomAux ? settings.auxLlm.apiKey : env.AUX_LLM_API_KEY) || primary.apiKey
  ).trim()
  const model = (
    (useCustomAux ? settings.auxLlm.model : env.AUX_LLM_MODEL) || primary.model
  ).trim()
  const explicit = useCustomAux
    ? settings.auxLlm.provider
    : ((env.AUX_LLM_PROVIDER as LLMProvider | undefined) ?? 'auto')

  return {
    provider: detectProviderFromBaseUrl(baseUrl, explicit),
    baseUrl,
    apiKey,
    model,
    disableThinking: true,
    timeoutMs: 25_000,
  }
}

export function resolveTTSConfig(
  settings: AppSettings,
  env: NodeJS.ProcessEnv = process.env,
): ResolvedTTSConfig {
  const primary = resolvePrimaryLLMConfig(settings, env)
  return {
    baseUrl: cleanUrl(settings.tts.baseUrl || env.TTS_BASE_URL || primary.baseUrl, primary.baseUrl),
    apiKey: (settings.tts.apiKey || env.TTS_API_KEY || primary.apiKey).trim(),
    model: (settings.tts.model || env.TTS_MODEL || 'tts-1').trim(),
    voice: (settings.tts.voice || env.TTS_VOICE || 'alloy').trim(),
    timeoutMs: 30_000,
  }
}

export function resolveSTTConfig(
  settings: AppSettings,
  env: NodeJS.ProcessEnv = process.env,
): ResolvedSTTConfig {
  const primary = resolvePrimaryLLMConfig(settings, env)
  return {
    baseUrl: cleanUrl(settings.stt.baseUrl || env.STT_BASE_URL || primary.baseUrl, primary.baseUrl),
    apiKey: (settings.stt.apiKey || env.STT_API_KEY || primary.apiKey).trim(),
    model: (settings.stt.model || env.STT_MODEL || 'whisper-1').trim(),
    timeoutMs: 30_000,
  }
}

export async function loadPrimaryLLMConfig(dataDir = DEFAULT_DATA_DIR): Promise<ResolvedLLMConfig> {
  return resolvePrimaryLLMConfig(await readRawSettings(dataDir))
}

export async function loadAuxLLMConfig(dataDir = DEFAULT_DATA_DIR): Promise<ResolvedLLMConfig> {
  return resolveAuxLLMConfig(await readRawSettings(dataDir))
}

export async function loadTTSConfig(dataDir = DEFAULT_DATA_DIR): Promise<ResolvedTTSConfig> {
  return resolveTTSConfig(await readRawSettings(dataDir))
}

export async function loadSTTConfig(dataDir = DEFAULT_DATA_DIR): Promise<ResolvedSTTConfig> {
  return resolveSTTConfig(await readRawSettings(dataDir))
}

export function maskSecret(secret: string): string {
  const trimmed = secret.trim()
  if (!trimmed) return ''
  if (trimmed.length <= 8) return '••••••••'
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`
}
