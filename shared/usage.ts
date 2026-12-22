import { z } from 'zod'

const count = z.number().int().nonnegative()
// 白名单同时约束写盘和历史文件回读，避免透传调用方额外附带的上下文。
export const usageRecord = z.object({
  timestamp: z.iso.datetime(),
  provider: z.string(),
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
