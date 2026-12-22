import { z } from 'zod'
import type { UsageReport } from 'mrcap-llm'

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
  // 保持已有账本和浏览器单价键不变。
  vendor: vendor.or(z.literal('custom').transform(() => '自定义服务' as const)).optional(),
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
export type UsageEvent = UsageReport
