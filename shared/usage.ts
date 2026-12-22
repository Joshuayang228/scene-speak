import { z } from 'zod'
import { isDeepSeekMediaEndpoint, type LLMUsageReport } from 'mrcap-llm'

const count = z.number().int().nonnegative()
const vendor = z.enum(['DeepSeek', 'OpenAI', 'Google', 'Anthropic', '自定义服务'])
const media = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('tts'), characters: count }),
  z.object({ kind: z.literal('stt'), bytes: count }),
])
// 白名单同时约束写盘和历史文件回读，避免透传调用方额外附带的上下文。
export const usageRecord = z.object({
  timestamp: z.iso.datetime(),
  provider: z.string(),
  vendor: vendor.optional(),
  media: media.optional(),
  model: z.string(),
  caller: z.string().default('未分类'),
  durationMs: count,
  firstTokenMs: count.optional(),
  ok: z.boolean(),
  errorCode: z.string().optional(),
  failoverUsed: z.boolean(),
  usage: z.object({
    promptTokens: count,
    completionTokens: count,
    cacheReadTokens: count.optional(),
    cacheCreationTokens: count.optional(),
  }).nullable(),
})
export type UsageRecord = z.infer<typeof usageRecord>
export type UsageEvent = Omit<UsageRecord, 'timestamp' | 'caller'> & { caller?: string }

// provider 沿用历史协议字段。仅按官方主机归属服务商，代理地址和请求内容均不入账。
export function vendorOf(baseUrl: string): z.infer<typeof vendor> {
  try {
    switch (new URL(baseUrl).hostname) {
      case 'api.deepseek.com': return 'DeepSeek'
      case 'api.openai.com': return 'OpenAI'
      case 'generativelanguage.googleapis.com': return 'Google'
      case 'api.anthropic.com': return 'Anthropic'
    }
  } catch { /* 无法识别的地址按自定义服务展示 */ }
  return '自定义服务'
}

export function textUsage(report: LLMUsageReport, baseUrl: string): UsageEvent {
  return { ...report, vendor: report.failoverUsed ? undefined : vendorOf(baseUrl) }
}

// 只包裹远端调用，避免把离线命中及本地写盘失败算作模型请求。账本故障不能触发重复付费。
export async function trackSpeech<T>(
  config: { baseUrl: string; model: string; speechProtocol?: 'auto' | 'openai' | 'deepseek' },
  input: z.infer<typeof media>,
  write: (event: UsageEvent) => Promise<void>,
  request: () => Promise<T>,
): Promise<T> {
  const deep = isDeepSeekMediaEndpoint(config.baseUrl, config.speechProtocol)
  const tts = input.kind === 'tts'
  const start = Date.now()
  let ok = false
  try {
    const value = await request()
    ok = true
    return value
  } finally {
    try {
      await write({
        vendor: vendorOf(config.baseUrl), provider: deep ? 'deepseek' : 'openai',
        model: deep ? (tts ? 'deepseek-tts' : 'DeepSeek ASR') : config.model.trim() || (tts ? 'tts-1' : 'whisper-1'),
        caller: tts ? '语音配音' : '语音识别', media: input, usage: null,
        durationMs: Math.max(0, Date.now() - start), ok, failoverUsed: false,
      })
    } catch { console.warn('语音用量写入失败，请检查本地存储') }
  }
}
