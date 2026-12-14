import type { ZodType } from 'zod'
import type { ResolvedLLMConfig } from './config-factory.js'

/**
 * 统一多 Provider LLM 客户端（参考 ../my-agent/electron/main/llm/ 精简移植）
 * 支持 OpenAI 兼容 / Gemini / Anthropic，内置指数退避重试与 JSON 结构化输出校验。
 */

export interface LLMMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface ChatCompleteOptions {
  config: ResolvedLLMConfig
  messages: LLMMessage[]
  temperature?: number
  jsonMode?: boolean
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599)
}

async function fetchWithRetry(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  let lastError: unknown
  for (let attempt = 0; attempt <= 2; attempt += 1) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const res = await fetch(url, { ...init, signal: controller.signal })
      clearTimeout(timer)
      if (!res.ok && isRetryableStatus(res.status) && attempt < 2) {
        await new Promise((r) => setTimeout(r, 400 * 2 ** attempt))
        continue
      }
      return res
    } catch (err) {
      clearTimeout(timer)
      lastError = err
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 400 * 2 ** attempt))
        continue
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error('模型服务请求失败')
}

export async function chatComplete(options: ChatCompleteOptions): Promise<string> {
  const { config, messages, temperature = 0.4, jsonMode = false } = options
  if (!config.apiKey && !config.baseUrl.includes('localhost') && !config.baseUrl.includes('127.0.0.1')) {
    throw new Error('请先在设置中配置大模型 API Key')
  }

  if (config.provider === 'anthropic') {
    const systemMsg = messages.find((m) => m.role === 'system')?.content ?? ''
    const nonSystem = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({ role: m.role, content: m.content }))
    const res = await fetchWithRetry(
      `${config.baseUrl}/messages`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': config.apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: config.model,
          max_tokens: 2048,
          temperature,
          system: systemMsg,
          messages: nonSystem,
        }),
      },
      config.timeoutMs,
    )
    if (!res.ok) {
      throw new Error(`模型服务返回异常（HTTP ${res.status}）`)
    }
    const payload = (await res.json()) as { content?: Array<{ type: string; text?: string }> }
    const text = payload.content?.find((c) => c.type === 'text')?.text?.trim()
    if (!text) throw new Error('模型返回内容为空')
    return text
  }

  if (config.provider === 'gemini') {
    const systemMsg = messages.find((m) => m.role === 'system')?.content
    const contents = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      }))
    const endpoint = `${config.baseUrl}/models/${encodeURIComponent(config.model)}:generateContent?key=${encodeURIComponent(config.apiKey)}`
    const body: Record<string, unknown> = {
      contents,
      generationConfig: {
        temperature,
        ...(jsonMode ? { responseMimeType: 'application/json' } : {}),
      },
    }
    if (systemMsg) {
      body.systemInstruction = { parts: [{ text: systemMsg }] }
    }
    const res = await fetchWithRetry(
      endpoint,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
      config.timeoutMs,
    )
    if (!res.ok) {
      throw new Error(`模型服务返回异常（HTTP ${res.status}）`)
    }
    const payload = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>
    }
    const text = payload.candidates?.[0]?.content?.parts?.[0]?.text?.trim()
    if (!text) throw new Error('模型返回内容为空')
    return text
  }

  // 默认 OpenAI 兼容协议（覆盖 OpenAI / DeepSeek / Groq / OpenRouter / Ollama 等）
  const body: Record<string, unknown> = {
    model: config.model,
    messages,
    temperature,
  }
  if (jsonMode) {
    body.response_format = { type: 'json_object' }
  }
  if (
    config.disableThinking &&
    /deepseek\.com|bigmodel\.cn|dashscope\.aliyuncs\.com/i.test(config.baseUrl)
  ) {
    body.thinking = { type: 'disabled' }
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (config.apiKey) {
    headers.Authorization = `Bearer ${config.apiKey}`
  }

  const res = await fetchWithRetry(
    `${config.baseUrl}/chat/completions`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    },
    config.timeoutMs,
  )
  if (!res.ok) {
    throw new Error(`模型服务返回异常（HTTP ${res.status}）`)
  }
  const payload = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>
  }
  const text = payload.choices?.[0]?.message?.content?.trim()
  if (!text) throw new Error('模型返回内容为空')
  return text
}

/**
 * 从模型输出中稳健提取 JSON（兼容偶发 ```json ... ``` 包裹），并通过 Zod 契约强校验。
 */
export function extractJsonString(raw: string): string {
  const trimmed = raw.trim()
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fenced?.[1]) return fenced[1].trim()
  const firstBrace = trimmed.indexOf('{')
  const lastBrace = trimmed.lastIndexOf('}')
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1)
  }
  return trimmed
}

export async function chatCompleteJson<T>(
  options: Omit<ChatCompleteOptions, 'jsonMode'>,
  schema: ZodType<T>,
  normalize?: (raw: unknown) => unknown,
): Promise<T> {
  const raw = await chatComplete({ ...options, jsonMode: true })
  const extracted = extractJsonString(raw)
  let parsed: unknown
  try {
    parsed = JSON.parse(extracted)
  } catch {
    throw new Error('模型返回的 JSON 格式无法解析，请重试')
  }
  const normalized = normalize ? normalize(parsed) : parsed
  const result = schema.safeParse(normalized)
  if (!result.success) {
    console.warn('[llm] structured output schema mismatch:', JSON.stringify(result.error.issues))
    throw new Error('模型返回结构不完整，请重试一次')
  }
  return result.data
}

/**
 * 拉取当前服务商可用模型列表（兼容 OpenAI /models 与 Gemini /v1beta/models）
 */
export async function listProviderModels(config: ResolvedLLMConfig): Promise<string[]> {
  if (!config.baseUrl) throw new Error('请先填写 Base URL')

  if (config.provider === 'gemini') {
    if (!config.apiKey) throw new Error('请先填写 API Key')
    const url = `${config.baseUrl}/models?key=${encodeURIComponent(config.apiKey)}`
    const res = await fetchWithRetry(url, { method: 'GET' }, 15_000)
    if (!res.ok) throw new Error(`获取模型列表失败（HTTP ${res.status}）`)
    const payload = (await res.json()) as { models?: Array<{ name?: string }> }
    return (payload.models ?? [])
      .map((m) => (m.name ?? '').replace(/^models\//, '').trim())
      .filter(Boolean)
      .sort()
  }

  const headers: Record<string, string> = {}
  if (config.apiKey) {
    headers.Authorization = `Bearer ${config.apiKey}`
  }
  if (config.provider === 'anthropic') {
    headers['x-api-key'] = config.apiKey
    headers['anthropic-version'] = '2023-06-01'
  }
  const res = await fetchWithRetry(`${config.baseUrl}/models`, { method: 'GET', headers }, 15_000)
  if (!res.ok) throw new Error(`获取模型列表失败（HTTP ${res.status}）`)
  const payload = (await res.json()) as { data?: Array<{ id?: string }> }
  return (payload.data ?? [])
    .map((m) => (m.id ?? '').trim())
    .filter(Boolean)
    .sort()
}
