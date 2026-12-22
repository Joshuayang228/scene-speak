import {
  chatComplete as mrcapChatComplete,
  chatJson,
  classifyLLMError,
  extractJsonString,
  listModels,
  prefersThinkingDisabledByHeuristic,
  testConnection,
  type LLMConfig,
} from 'mrcap-llm'
import type { ZodType } from 'zod'
import type { ResolvedLLMConfig } from './config-factory.js'
import { observeUsage } from '../services/usage-ledger.js'
import { textUsage } from '../../shared/usage.js'

/**
 * 业务层 LLM 薄适配（底层完全委托给中台包 `mrcap-llm`）。
 *
 * 背景：此前手抄的三协议 HTTP 客户端与 OpenMigo 产生漂移，缺失流式防截断、重试与安全回环校验。
 * 设计意图：保持既有 Agent 调用签名不变，把 `ResolvedLLMConfig` 映射为 `mrcap-llm` 的 `LLMConfig`。
 */

export interface LLMMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface ChatCompleteOptions {
  config: ResolvedLLMConfig
  messages: LLMMessage[]
  temperature?: number
  caller: string
  dataDir: string
  jsonMode?: boolean
}

export function toMrcapLLMConfig(config: ResolvedLLMConfig): LLMConfig {
  const shouldDisableThinking =
    config.disableThinking && prefersThinkingDisabledByHeuristic(config.baseUrl, config.model)
  return {
    provider: config.provider,
    baseUrl: config.baseUrl,
    apiKey: config.apiKey,
    model: config.model,
    connectTimeoutMs: config.timeoutMs,
    ...(shouldDisableThinking ? { thinking: { type: 'disabled' as const } } : {}),
  }
}

export { extractJsonString }

export async function chatComplete(options: ChatCompleteOptions): Promise<string> {
  const { config, messages, temperature = 0.4, jsonMode = false } = options
  try {
    return await mrcapChatComplete({
      config: toMrcapLLMConfig(config),
      messages,
      temperature,
      timeoutMs: config.timeoutMs,
      caller: options.caller,
      onUsage: report => observeUsage(options.dataDir)(textUsage(report, config.baseUrl)),
      ...(jsonMode ? { responseFormat: { type: 'json_object' as const } } : {}),
    })
  } catch (err) {
    throw new Error(classifyLLMError(err).message)
  }
}

export async function chatCompleteJson<T>(
  options: Omit<ChatCompleteOptions, 'jsonMode'>,
  schema: ZodType<T>,
  normalize?: (raw: unknown) => unknown,
): Promise<T> {
  const { config, messages, temperature = 0.4 } = options
  try {
    return await chatJson<T>({
      config: toMrcapLLMConfig(config),
      messages,
      temperature,
      timeoutMs: config.timeoutMs,
      caller: options.caller,
      onUsage: report => observeUsage(options.dataDir)(textUsage(report, config.baseUrl)),
      schema,
      normalize,
      repairAttempts: 1,
    })
  } catch (err) {
    throw new Error(classifyLLMError(err).message)
  }
}

export async function testProviderConnection(config: ResolvedLLMConfig): Promise<{ latencyMs: number; model: string }> {
  const res = await testConnection(toMrcapLLMConfig(config), { timeoutMs: 15_000 })
  if (!res.ok) {
    throw new Error(res.error)
  }
  return { latencyMs: res.latencyMs, model: res.model }
}

export async function listProviderModels(config: ResolvedLLMConfig): Promise<string[]> {
  const res = await listModels(toMrcapLLMConfig(config))
  if (!res.ok) {
    throw new Error(res.error)
  }
  return [...res.models].sort()
}
