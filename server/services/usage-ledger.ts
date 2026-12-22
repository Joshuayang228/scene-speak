import { createJsonLog } from 'mrcap-data/json'
import { resolve } from 'node:path'
import type { UsageEvent } from '../../shared/usage.js'
import { usageRecord as record } from '../../shared/usage.js'
export type { UsageRecord } from '../../shared/usage.js'
import { DEFAULT_DATA_DIR } from '../storage/json-store.js'

function ledger(dir: string) {
  return createJsonLog(resolve(dir, 'usage.json'), 2000, value => record.parse(value))
}

export function appendUsage(report: UsageEvent, dir = DEFAULT_DATA_DIR) {
  return ledger(dir).append({ ...report, timestamp: new Date().toISOString() })
}

export function observeUsage(dir: string) {
  return (report: UsageEvent) => appendUsage(report, dir).catch(() => {
    console.warn('本地用量写入失败，请检查账本格式和目录权限')
  })
}

export async function readUsage(dir = DEFAULT_DATA_DIR) {
  return ledger(dir).read()
}

export async function summarizeUsage(dir = DEFAULT_DATA_DIR) {
  const records = await readUsage(dir)
  const now = new Date()
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  const today = records.filter(row => new Date(row.timestamp) >= start && new Date(row.timestamp) <= now)
  const successes = today.filter(r => r.ok).length
  return {
    from: start.toISOString(), to: now.toISOString(),
    requests: today.length, successes, failures: today.length - successes,
    promptTokens: today.reduce((n, r) => n + (r.usage?.promptTokens ?? 0), 0),
    completionTokens: today.reduce((n, r) => n + (r.usage?.completionTokens ?? 0), 0),
    cacheTokens: today.reduce((n, r) => n + (r.usage?.cacheReadTokens ?? 0) + (r.usage?.cacheCreationTokens ?? 0), 0),
    recent: today.slice(-8).reverse(),
  }
}
