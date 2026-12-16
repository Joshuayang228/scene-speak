import { Capacitor, registerPlugin } from '@capacitor/core'
import type {
  AppSettings,
  CaptureSuggestion,
  CoachMessage,
  CoachSummaryGap,
  ExtractCorpusResult,
  GeneratedExpressionDraft,
  IntentProjectionGroup,
  LogicProjectionGroup,
  MasteryStatus,
  RecommendationResult,
  RefactorPlan,
  ScenarioMap,
  TreeStoreData,
  UpdateExpressionInput,
} from '../../shared/types'
import { nativeApi } from '../mobile/native-runtime'

export interface TreeSnapshotResponse {
  tree: TreeStoreData
  intents: IntentProjectionGroup[]
  logicGroups: LogicProjectionGroup[]
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...init?.headers,
    },
  })
  const payload = (await res.json().catch(() => ({}))) as { error?: string } & T
  if (!res.ok) {
    throw new Error(payload.error || `请求失败（HTTP ${res.status}）`)
  }
  return payload
}

const webApi = {
  getTree: () => requestJson<TreeSnapshotResponse>('/api/tree'),

  getScenarioMap: () => requestJson<ScenarioMap>('/api/scenario-map'),

  getRecommendation: (excludeIds: string[] = []) => {
    const query = excludeIds.length > 0 ? `?exclude=${encodeURIComponent(excludeIds.join(','))}` : ''
    return requestJson<{ recommendation: RecommendationResult | null }>(`/api/recommendation${query}`)
  },

  addExpressionsBatch: (body: {
    parentName: string
    scenarioName: string
    description?: string
    mapScenarioId?: string | null
    existingScenarioNodeId?: string | null
    drafts: GeneratedExpressionDraft[]
  }) =>
    requestJson<TreeSnapshotResponse>('/api/tree/expressions/batch', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateMastery: (id: string, mastery: MasteryStatus) =>
    requestJson<TreeSnapshotResponse>(`/api/tree/expressions/${encodeURIComponent(id)}/mastery`, {
      method: 'PATCH',
      body: JSON.stringify({ mastery }),
    }),

  promoteVariant: (id: string, variantId: string) =>
    requestJson<TreeSnapshotResponse>(
      `/api/tree/expressions/${encodeURIComponent(id)}/promote-variant`,
      {
        method: 'POST',
        body: JSON.stringify({ variantId }),
      },
    ),

  explainExpression: (id: string) =>
    requestJson<TreeSnapshotResponse>(
      `/api/tree/expressions/${encodeURIComponent(id)}/explain`,
      {
        method: 'POST',
      },
    ),

  updateExpression: (id: string, input: UpdateExpressionInput) =>
    requestJson<TreeSnapshotResponse>(`/api/tree/expressions/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),

  deleteExpression: (id: string) =>
    requestJson<TreeSnapshotResponse>(`/api/tree/expressions/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  renameNode: (id: string, name: string) =>
    requestJson<TreeSnapshotResponse>(`/api/tree/nodes/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ name }),
    }),

  deleteNode: (id: string) =>
    requestJson<TreeSnapshotResponse>(`/api/tree/nodes/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  generateScenarioDrafts: (body: {
    categoryName: string
    scenarioName: string
    description: string
  }) =>
    requestJson<{ drafts: GeneratedExpressionDraft[] }>('/api/gardener/generate-scenario', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  captureThought: (userInput: string) =>
    requestJson<{ suggestion: CaptureSuggestion }>('/api/gardener/capture', {
      method: 'POST',
      body: JSON.stringify({ userInput }),
    }),

  extractCorpus: (corpusText: string) =>
    requestJson<{ result: ExtractCorpusResult }>('/api/gardener/extract-corpus', {
      method: 'POST',
      body: JSON.stringify({ corpusText }),
    }),

  askExpression: (body: {
    situation: string
    primaryText: string
    variants?: string[]
    question: string
  }) =>
    requestJson<{ answer: string }>('/api/gardener/ask-expression', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  previewRefactor: (nodeId: string, instruction?: string) =>
    requestJson<{ plan: RefactorPlan }>('/api/gardener/refactor-preview', {
      method: 'POST',
      body: JSON.stringify({ nodeId, instruction }),
    }),

  applyRefactor: (plan: RefactorPlan) =>
    requestJson<TreeSnapshotResponse>('/api/tree/refactor/apply', {
      method: 'POST',
      body: JSON.stringify(plan),
    }),

  coachReply: (body: {
    scopeLabel: string
    expressionIds: string[]
    history: CoachMessage[]
    userUtterance?: string
    crossScenario?: boolean
  }) =>
    requestJson<{ reply: string; turnIndex: number; suggestedEnd: boolean }>('/api/coach/reply', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  coachSummarize: (body: {
    scopeLabel: string
    history: CoachMessage[]
    expressionIds?: string[]
  }) =>
    requestJson<{ overallFeedback: string; gaps: CoachSummaryGap[] }>('/api/coach/summarize', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  synthesizeSpeech: (text: string) =>
    requestJson<{ cacheKey: string; audioUrl: string; cached: boolean }>('/api/tts', {
      method: 'POST',
      body: JSON.stringify({ text }),
    }),

  transcribeAudio: (audioBlob: Blob) => {
    const form = new FormData()
    const isWav = audioBlob.type.includes('wav')
    form.append('audio', audioBlob, isWav ? 'speech.wav' : 'recording.webm')
    return requestJson<{ text: string }>('/api/stt', {
      method: 'POST',
      body: form,
    })
  },

  getSettings: () =>
    requestJson<{
      settings: AppSettings
      hasKeys: { llm: boolean; auxLlm: boolean; tts: boolean; stt: boolean }
    }>('/api/settings'),

  saveSettings: (settings: AppSettings) =>
    requestJson<{ ok: boolean }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    }),

  testLlmConnection: (settings: AppSettings) =>
    requestJson<{ ok: boolean; latencyMs: number; model: string }>('/api/settings/test-llm', {
      method: 'POST',
      body: JSON.stringify(settings),
    }),

  fetchLlmModels: (settings: AppSettings) =>
    requestJson<{ models: string[] }>('/api/settings/models', {
      method: 'POST',
      body: JSON.stringify(settings),
    }),

  importTree: (tree: TreeStoreData) =>
    requestJson<TreeSnapshotResponse>('/api/tree/import', {
      method: 'PUT',
      body: JSON.stringify(tree),
    }),
}

/**
 * 自动按运行环境分流：
 * - 安卓 Capacitor 单机 APK → 走纯前端离线 IndexedDB + 原生 HTTP 引擎（nativeApi）
 * - 电脑 Web 开发版 → 走本地 Express REST API（webApi）
 */
export const api: typeof webApi = Capacitor.isNativePlatform() ? nativeApi : webApi

let activeAudio: HTMLAudioElement | null = null
let activeAudioFinish: (() => void) | null = null
let playSeq = 0

/**
 * 停止当前正在播放的语音并立即结算其 Promise。
 * 背景：audio.pause() 不会触发 onended，若不主动结算上一条 Promise，
 * 切换卡片播放或中断连播时原卡片的加载圈会永久挂起。
 */
export function stopActiveAudio(): void {
  playSeq += 1
  if (activeAudio) {
    const audio = activeAudio
    activeAudio = null
    audio.onended = null
    audio.onerror = null
    audio.onloadedmetadata = null
    audio.pause()
    audio.currentTime = 0
  }
  if (activeAudioFinish) {
    const finish = activeAudioFinish
    activeAudioFinish = null
    finish()
  }
}

interface SceneSpeakNativeBridge {
  startKeepAlive(options: { title: string }): Promise<void>
  stopKeepAlive(): Promise<void>
  shareJsonBackup(options: { fileName: string; content: string }): Promise<{ ok: boolean }>
}

const SceneSpeakNative = registerPlugin<SceneSpeakNativeBridge>('SceneSpeakNative')

/**
 * 开启连播后台保活（Android 端启动 mediaPlayback 前台服务与 WakeLock；同时写入浏览器 MediaSession 元信息）
 */
export async function startBackgroundKeepAlive(title: string): Promise<void> {
  if ('mediaSession' in navigator && typeof MediaMetadata !== 'undefined') {
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title,
        artist: 'SceneSpeak',
      })
      navigator.mediaSession.playbackState = 'playing'
    } catch {
      // 忽略不支持 MediaSession 的环境
    }
  }
  if (Capacitor.isNativePlatform()) {
    try {
      await SceneSpeakNative.startKeepAlive({ title })
    } catch (err) {
      console.warn('[BackgroundKeepAlive] 启动后台保活失败：', err)
    }
  }
}

export async function stopBackgroundKeepAlive(): Promise<void> {
  if ('mediaSession' in navigator) {
    try {
      navigator.mediaSession.playbackState = 'none'
    } catch {
      // 忽略
    }
  }
  if (Capacitor.isNativePlatform()) {
    try {
      await SceneSpeakNative.stopKeepAlive()
    } catch (err) {
      console.warn('[BackgroundKeepAlive] 停止后台保活失败：', err)
    }
  }
}

/**
 * 导出 JSON 备份：Android 单机版拉起系统原生分享面板，桌面 Web 端触发文件下载
 */
export async function exportJsonBackup(fileName: string, content: string): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    await SceneSpeakNative.shareJsonBackup({ fileName, content })
    return
  }
  const blob = new Blob([content], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  a.click()
  URL.revokeObjectURL(url)
}

export async function playSpeechText(text: string, speed = 1.0): Promise<void> {
  stopActiveAudio()
  const mySeq = playSeq
  const { audioUrl } = await api.synthesizeSpeech(text)
  if (mySeq !== playSeq) return

  return new Promise((resolve, reject) => {
    const audio = new Audio(audioUrl)
    const rate = Math.min(1.5, Math.max(0.6, speed))
    audio.playbackRate = rate
    let settled = false
    let safetyTimer: number | null = null

    const cleanup = () => {
      if (safetyTimer !== null) {
        window.clearTimeout(safetyTimer)
        safetyTimer = null
      }
      audio.onended = null
      audio.onerror = null
      audio.onloadedmetadata = null
      if (activeAudio === audio) activeAudio = null
      if (activeAudioFinish === finishResolve) activeAudioFinish = null
    }

    const finishResolve = () => {
      if (settled) return
      settled = true
      cleanup()
      resolve()
    }

    const finishReject = (err: Error) => {
      if (settled) return
      settled = true
      cleanup()
      reject(err)
    }

    activeAudio = audio
    activeAudioFinish = finishResolve

    audio.onloadedmetadata = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        const expectedMs = Math.ceil((audio.duration / rate) * 1000) + 1200
        safetyTimer = window.setTimeout(finishResolve, expectedMs)
      }
    }
    audio.onended = finishResolve
    audio.onerror = () => finishReject(new Error('音频播放失败'))
    audio.play().catch((err) => {
      finishReject(err instanceof Error ? err : new Error('音频播放失败'))
    })
  })
}

/**
 * 将浏览器录制的 WebM/Ogg 音频解码并编码为 16kHz 单声道 16-bit PCM WAV，
 * 以同时兼容 DeepSeek /v1/tools/asr 与 OpenAI Whisper 等所有标准 STT 接口。
 */
export async function blobToPcm16Wav(blob: Blob): Promise<Blob> {
  const arrayBuffer = await blob.arrayBuffer()
  const audioCtx = new AudioContext({ sampleRate: 16000 })
  try {
    const decoded = await audioCtx.decodeAudioData(arrayBuffer.slice(0))
    const channelData = decoded.getChannelData(0)
    const sampleRate = decoded.sampleRate
    const numSamples = channelData.length
    const buffer = new ArrayBuffer(44 + numSamples * 2)
    const view = new DataView(buffer)

    const writeStr = (offset: number, str: string) => {
      for (let i = 0; i < str.length; i += 1) {
        view.setUint8(offset + i, str.charCodeAt(i))
      }
    }

    writeStr(0, 'RIFF')
    view.setUint32(4, 36 + numSamples * 2, true)
    writeStr(8, 'WAVE')
    writeStr(12, 'fmt ')
    view.setUint32(16, 16, true) // PCM chunk size
    view.setUint16(20, 1, true) // PCM format
    view.setUint16(22, 1, true) // mono
    view.setUint32(24, sampleRate, true)
    view.setUint32(28, sampleRate * 2, true)
    view.setUint16(32, 2, true)
    view.setUint16(34, 16, true) // 16-bit
    writeStr(36, 'data')
    view.setUint32(40, numSamples * 2, true)

    let offset = 44
    for (let i = 0; i < numSamples; i += 1) {
      const s = Math.max(-1, Math.min(1, channelData[i]))
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true)
      offset += 2
    }

    return new Blob([buffer], { type: 'audio/wav' })
  } finally {
    await audioCtx.close()
  }
}
