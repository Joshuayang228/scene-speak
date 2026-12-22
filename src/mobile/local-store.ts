import type { UsageEvent } from '../../shared/usage'
import { usageRecord } from '../../shared/usage'
import {
  AppSettingsSchema,
  TreeStoreDataSchema,
  type AppSettings,
  type TargetLanguage,
  type TreeStoreData,
} from '../../shared/types'

/**
 * 手机端纯本地持久化存储（IndexedDB）
 * 设计意图：脱离电脑端 Express 服务，在安卓 APK 内独立保存场景树、配置与离线 WAV 音频缓存，
 * 通勤断网时也能直接秒播已学表达；同时支持 JSON 备份导出与导入迁移。
 */

const DB_NAME = 'scenario-english-local-db'
const DB_VERSION = 1
const KV_STORE = 'kv'
const AUDIO_STORE = 'audio'

const DEFAULT_SETTINGS: AppSettings = AppSettingsSchema.parse({
  llm: {
    provider: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: '',
    model: 'deepseek-flash',
  },
  auxLlm: { enabled: false, provider: 'auto', baseUrl: '', apiKey: '', model: '' },
  tts: { baseUrl: '', apiKey: '', model: 'tts-1', voice: 'stella' },
  stt: { baseUrl: '', apiKey: '', model: 'whisper-1' },
  theme: 'porcelain-blue',
  showRecommendationReason: true,
  targetLanguage: 'en',
})

function createEmptyTree(): TreeStoreData {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    nodes: [],
    expressions: [],
  }
}

let dbPromise: Promise<IDBDatabase> | null = null

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(KV_STORE)) {
        db.createObjectStore(KV_STORE)
      }
      if (!db.objectStoreNames.contains(AUDIO_STORE)) {
        db.createObjectStore(AUDIO_STORE)
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('无法打开本地离线数据库'))
  })
  return dbPromise
}

async function kvGet<T>(key: string): Promise<T | undefined> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(KV_STORE, 'readonly')
    const req = tx.objectStore(KV_STORE).get(key)
    req.onsuccess = () => resolve(req.result as T | undefined)
    req.onerror = () => reject(req.error ?? new Error('读取本地数据失败'))
  })
}

async function kvSet<T>(key: string, value: T): Promise<void> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(KV_STORE, 'readwrite')
    tx.objectStore(KV_STORE).put(value, key)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('写入本地数据失败'))
  })
}

function resolveTreeStorageKey(lang: TargetLanguage): string {
  return lang === 'en' ? 'tree' : `tree:${lang}`
}

let idbTreeLockQueue: Promise<void> = Promise.resolve()

/**
 * Android 端 IndexedDB 轻量串行锁：
 * 防止连续快速点击（如连点多张卡的掌握状态）或切语种瞬间的读—改—写丢更新。
 */
export async function withIdbTreeLock<T>(
  fn: (lang: TargetLanguage) => Promise<T>,
): Promise<T> {
  const prev = idbTreeLockQueue
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  idbTreeLockQueue = prev.then(() => gate)

  await prev
  try {
    const lang = (await idbReadSettings()).targetLanguage
    return await fn(lang)
  } finally {
    release()
  }
}

export async function idbReadTree(lang?: TargetLanguage): Promise<TreeStoreData> {
  const activeLang = lang ?? (await idbReadSettings()).targetLanguage
  const raw = await kvGet<unknown>(resolveTreeStorageKey(activeLang))
  if (!raw) return createEmptyTree()
  const parsed = TreeStoreDataSchema.safeParse(raw)
  return parsed.success ? parsed.data : createEmptyTree()
}

export async function idbWriteTree(
  data: TreeStoreData,
  lang?: TargetLanguage,
): Promise<TreeStoreData> {
  const activeLang = lang ?? (await idbReadSettings()).targetLanguage
  const stamped = TreeStoreDataSchema.parse({
    ...data,
    updatedAt: new Date().toISOString(),
  })
  await kvSet(resolveTreeStorageKey(activeLang), stamped)
  return stamped
}

export async function idbReadSettings(): Promise<AppSettings> {
  const raw = await kvGet<unknown>('settings')
  if (!raw) return { ...DEFAULT_SETTINGS }
  const parsed = AppSettingsSchema.safeParse(raw)
  return parsed.success ? parsed.data : { ...DEFAULT_SETTINGS }
}

export async function idbWriteSettings(settings: AppSettings): Promise<AppSettings> {
  const validated = AppSettingsSchema.parse(settings)
  await kvSet('settings', validated)
  return validated
}

export async function idbReadAudio(cacheKey: string): Promise<Blob | undefined> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(AUDIO_STORE, 'readonly')
    const req = tx.objectStore(AUDIO_STORE).get(cacheKey)
    req.onsuccess = () => resolve(req.result as Blob | undefined)
    req.onerror = () => reject(req.error ?? new Error('读取本地音频缓存失败'))
  })
}

export async function idbWriteAudio(cacheKey: string, blob: Blob): Promise<void> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(AUDIO_STORE, 'readwrite')
    tx.objectStore(AUDIO_STORE).put(blob, cacheKey)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('写入本地音频缓存失败'))
  })
}

export async function idbReadUsage() {
  return usageRecord.array().parse((await kvGet<unknown>('usage')) ?? [])
}

// 并发生成可能同时完成。将读、追加与裁剪放进同一个事务，避免后写覆盖前一笔。
export async function idbAppendUsage(report: UsageEvent) {
  const row = usageRecord.parse({ ...report, timestamp: new Date().toISOString() })
  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(KV_STORE, 'readwrite')
    const store = tx.objectStore(KV_STORE)
    const req = store.get('usage')
    req.onsuccess = () => {
      const rows = usageRecord.array().safeParse(req.result ?? [])
      if (!rows.success) return tx.abort()
      store.put([...rows.data.slice(-1999), row], 'usage')
    }
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error ?? new Error('本地账本写入失败'))
  })
}
