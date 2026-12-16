import { Capacitor, CapacitorHttp } from '@capacitor/core'
import pkg from '../../package.json'

export const APP_VERSION: string = pkg.version
const UPDATE_MANIFEST_URL = 'https://aithoughts.cn/downloads/scenespeak-latest.json'

export interface AppUpdateInfo {
  version: string
  downloadUrl: string
  releasePageUrl: string
  notes: string
}

/**
 * 语义化版本号比对（支持 v0.2.1 / 0.2.1 格式）：
 * 返回 >0 表示 a > b，0 表示相等，<0 表示 a < b。
 */
export function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0)
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0)
  const len = Math.max(pa.length, pb.length, 3)
  for (let i = 0; i < len; i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

/**
 * 静默拉取境内版本清单判断是否有可用新版本：
 * - 离线或网络超时直接返回 null，不打扰学习流程
 * - 仅当远端版本严格大于当前 APP_VERSION 时返回更新信息
 */
export async function checkForAppUpdate(): Promise<AppUpdateInfo | null> {
  try {
    let payload: unknown
    if (Capacitor.isNativePlatform()) {
      const res = await CapacitorHttp.get({
        url: `${UPDATE_MANIFEST_URL}?t=${Date.now()}`,
        connectTimeout: 6000,
        readTimeout: 6000,
      })
      if (res.status < 200 || res.status >= 300) return null
      payload = typeof res.data === 'string' ? JSON.parse(res.data) : res.data
    } else {
      const controller = new AbortController()
      const timer = window.setTimeout(() => controller.abort(), 6000)
      try {
        const res = await fetch(`${UPDATE_MANIFEST_URL}?t=${Date.now()}`, {
          signal: controller.signal,
          cache: 'no-store',
        })
        if (!res.ok) return null
        payload = await res.json()
      } finally {
        window.clearTimeout(timer)
      }
    }

    if (!payload || typeof payload !== 'object') return null
    const obj = payload as Record<string, unknown>
    const version = typeof obj.version === 'string' ? obj.version.trim() : ''
    const downloadUrl = typeof obj.downloadUrl === 'string' ? obj.downloadUrl.trim() : ''
    if (!version || !downloadUrl) return null
    if (compareSemver(version, APP_VERSION) <= 0) return null

    return {
      version,
      downloadUrl,
      releasePageUrl:
        typeof obj.releasePageUrl === 'string' && obj.releasePageUrl.trim()
          ? obj.releasePageUrl.trim()
          : 'https://github.com/Joshuayang228/scene-speak/releases/latest',
      notes: typeof obj.notes === 'string' ? obj.notes.trim() : '',
    }
  } catch {
    return null
  }
}
