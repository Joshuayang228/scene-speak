import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  AppSettingsSchema,
  ScenarioMapSchema,
  TargetLanguageSchema,
  TreeStoreDataSchema,
  type AppSettings,
  type ScenarioMap,
  type TargetLanguage,
  type TreeStoreData,
} from '../../shared/types.js'

/**
 * 本地开放 JSON 存储层（原子写盘 + 路径防穿越）
 * 设计意图：数据以开放 UTF-8 JSON 落盘于 data/，既满足纯本地零黑盒，
 * 也方便外部本地 Agent 直接读取；每次写入先写临时文件再 rename，防止中断损坏。
 */

export const DEFAULT_DATA_DIR = path.resolve(process.cwd(), 'data')

export function resolveSafeDataPath(baseDir: string, ...segments: string[]): string {
  const root = path.resolve(baseDir)
  const target = path.resolve(root, ...segments)
  const relative = path.relative(root, target)
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('非法文件路径访问')
  }
  return target
}

export async function atomicWriteJson(filePath: string, data: unknown): Promise<void> {
  const dir = path.dirname(filePath)
  await fs.mkdir(dir, { recursive: true })
  const tmpPath = `${filePath}.${randomUUID()}.tmp`
  await fs.writeFile(tmpPath, JSON.stringify(data, null, 2), 'utf-8')
  await fs.rename(tmpPath, filePath)
}

export function createEmptyTreeData(): TreeStoreData {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    nodes: [],
    expressions: [],
  }
}

/**
 * 按语种映射独立场景树文件名：
 * - en 保持 tree.json，100% 兼容老用户数据
 * - 其他语种映射为 tree.<lang>.json，经过白名单枚举校验防路径穿越
 */
export function resolveTreeFileName(lang: TargetLanguage): string {
  const safeLang = TargetLanguageSchema.parse(lang)
  return safeLang === 'en' ? 'tree.json' : `tree.${safeLang}.json`
}

/**
 * 按目录维度的轻量串行互斥锁：
 * 背景：原子 rename 能防止文件写损，但并发读—改—写仍可能丢更新或撞上切语种竞态。
 * 设计意图：用 Promise 链把同一数据目录的树变更串行化，并在临界区内锁定单次操作的语种。
 */
const treeLockQueues = new Map<string, Promise<void>>()

export async function withTreeLock<T>(
  dataDir: string,
  fn: (lang: TargetLanguage) => Promise<T>,
): Promise<T> {
  const key = path.resolve(dataDir)
  const prev = treeLockQueues.get(key) ?? Promise.resolve()
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const tail = prev.then(() => gate)
  treeLockQueues.set(key, tail)

  await prev
  try {
    const lang = (await readRawSettings(dataDir)).targetLanguage
    return await fn(lang)
  } finally {
    release()
    if (treeLockQueues.get(key) === tail) {
      treeLockQueues.delete(key)
    }
  }
}

export async function readTreeData(
  dataDir: string = DEFAULT_DATA_DIR,
  lang?: TargetLanguage,
): Promise<TreeStoreData> {
  const activeLang = lang ?? (await readRawSettings(dataDir)).targetLanguage
  const filePath = resolveSafeDataPath(dataDir, resolveTreeFileName(activeLang))
  try {
    const raw = await fs.readFile(filePath, 'utf-8')
    return TreeStoreDataSchema.parse(JSON.parse(raw))
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      const empty = createEmptyTreeData()
      await atomicWriteJson(filePath, empty)
      return empty
    }
    throw err
  }
}

export async function writeTreeData(
  data: TreeStoreData,
  dataDir: string = DEFAULT_DATA_DIR,
  lang?: TargetLanguage,
): Promise<TreeStoreData> {
  const activeLang = lang ?? (await readRawSettings(dataDir)).targetLanguage
  const validated = TreeStoreDataSchema.parse({
    ...data,
    updatedAt: new Date().toISOString(),
  })
  const filePath = resolveSafeDataPath(dataDir, resolveTreeFileName(activeLang))
  await atomicWriteJson(filePath, validated)
  return validated
}

export async function readScenarioMap(dataDir: string = DEFAULT_DATA_DIR): Promise<ScenarioMap> {
  const filePath = resolveSafeDataPath(dataDir, 'scenario_map.json')
  const raw = await fs.readFile(filePath, 'utf-8')
  return ScenarioMapSchema.parse(JSON.parse(raw))
}

export async function readRawSettings(dataDir: string = DEFAULT_DATA_DIR): Promise<AppSettings> {
  const filePath = resolveSafeDataPath(dataDir, 'settings.json')
  try {
    const raw = await fs.readFile(filePath, 'utf-8')
    return AppSettingsSchema.parse(JSON.parse(raw))
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return AppSettingsSchema.parse({
        llm: {},
        auxLlm: {},
        tts: {},
        stt: {},
      })
    }
    throw err
  }
}

export async function writeRawSettings(
  settings: AppSettings,
  dataDir: string = DEFAULT_DATA_DIR,
): Promise<AppSettings> {
  const validated = AppSettingsSchema.parse(settings)
  const filePath = resolveSafeDataPath(dataDir, 'settings.json')
  await atomicWriteJson(filePath, validated)
  return validated
}
