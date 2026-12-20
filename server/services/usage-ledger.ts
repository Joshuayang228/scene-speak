import fs from 'node:fs/promises'
import path from 'node:path'
import type { LLMUsageReport } from 'mrcap-llm'
import { atomicWriteJson, DEFAULT_DATA_DIR } from '../storage/json-store.js'

export interface UsageRecord extends LLMUsageReport { timestamp: string }
export interface UsageSummary { from: string; to: string; requests: number; successes: number; failures: number; promptTokens: number; completionTokens: number; cacheTokens: number; recent: UsageRecord[] }

const filePath = (dataDir = DEFAULT_DATA_DIR) => path.join(dataDir, 'usage.json')
export async function readUsage(dataDir = DEFAULT_DATA_DIR): Promise<UsageRecord[]> {
  try { const raw = JSON.parse(await fs.readFile(filePath(dataDir), 'utf8')); return Array.isArray(raw) ? raw : [] } catch (err) { if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []; throw err }
}
export async function appendUsage(report: LLMUsageReport, dataDir = DEFAULT_DATA_DIR): Promise<void> {
  const records = await readUsage(dataDir)
  records.push({ ...report, timestamp: new Date().toISOString() })
  await atomicWriteJson(filePath(dataDir), records.slice(-2000))
}
export async function summarizeUsage(dataDir = DEFAULT_DATA_DIR): Promise<UsageSummary> {
  const now = new Date(); const fromDate = new Date(now); fromDate.setHours(0, 0, 0, 0)
  const records = (await readUsage(dataDir)).filter(r => r.timestamp >= fromDate.toISOString())
  return { from: fromDate.toISOString(), to: now.toISOString(), requests: records.length, successes: records.filter(r => r.ok).length, failures: records.filter(r => !r.ok).length, promptTokens: records.reduce((n, r) => n + (r.usage?.promptTokens ?? 0), 0), completionTokens: records.reduce((n, r) => n + (r.usage?.completionTokens ?? 0), 0), cacheTokens: records.reduce((n, r) => n + (r.usage?.cacheReadTokens ?? 0) + (r.usage?.cacheCreationTokens ?? 0), 0), recent: records.slice(-8).reverse() }
}
