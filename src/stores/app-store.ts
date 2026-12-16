import { create } from 'zustand'
import type {
  AppSettings,
  IntentProjectionGroup,
  LogicProjectionGroup,
  LogicTag,
  MasteryStatus,
  RecommendationResult,
  ScenarioMap,
  TreeStoreData,
} from '../../shared/types'
import { api, type TreeSnapshotResponse } from '../services/api'
import { checkForAppUpdate, type AppUpdateInfo } from '../services/update-checker'
import { normalizeThemeId, type ThemeId } from '../shared/design-asset-registry'

export type ViewMode = 'scenario' | 'intent'
export type ActivePage = 'home' | 'browse'
export type MasteryFilter = 'all' | MasteryStatus
export type PlaybackSpeed = 0.8 | 1.0 | 1.5

export interface ToastItem {
  id: string
  tone: 'info' | 'success' | 'error'
  message: string
}

interface AppState {
  tree: TreeStoreData
  intents: IntentProjectionGroup[]
  logicGroups: LogicProjectionGroup[]
  scenarioMap: ScenarioMap | null
  recommendation: RecommendationResult | null
  excludedRecIds: string[]
  loadingTree: boolean
  loadingRec: boolean

  activePage: ActivePage
  viewMode: ViewMode
  selectedNodeId: string | null
  selectedIntentCategory: string | null
  selectedLogicTag: LogicTag | null
  masteryFilter: MasteryFilter
  playbackSpeed: PlaybackSpeed
  theme: ThemeId
  settings: AppSettings | null
  hasKeys: { llm: boolean; auxLlm: boolean; tts: boolean; stt: boolean }
  updateInfo: AppUpdateInfo | null

  toasts: ToastItem[]

  hydrate: () => Promise<void>
  checkUpdate: () => Promise<AppUpdateInfo | null>
  applySnapshot: (snap: TreeSnapshotResponse) => void
  refreshRecommendation: (skipCurrent?: boolean) => Promise<void>
  setActivePage: (page: ActivePage) => void
  setViewMode: (mode: ViewMode) => void
  selectNode: (nodeId: string | null) => void
  selectIntent: (category: string | null) => void
  selectLogicTag: (tag: LogicTag | null) => void
  setMasteryFilter: (filter: MasteryFilter) => void
  setPlaybackSpeed: (speed: PlaybackSpeed) => void
  setTheme: (theme: ThemeId) => void
  reloadSettings: () => Promise<void>
  pushToast: (message: string, tone?: ToastItem['tone']) => void
  dismissToast: (id: string) => void
}

const emptyTree: TreeStoreData = {
  version: 1,
  updatedAt: '',
  nodes: [],
  expressions: [],
}

function applyThemeToDom(theme: ThemeId): void {
  const normalized = normalizeThemeId(theme)
  document.documentElement.dataset.theme = normalized
  try {
    localStorage.setItem('theme', normalized)
  } catch {
    // 隐私模式可能禁用 localStorage，忽略写入失败
  }
}

export const useAppStore = create<AppState>((set, get) => ({
  tree: emptyTree,
  intents: [],
  logicGroups: [],
  scenarioMap: null,
  recommendation: null,
  excludedRecIds: [],
  loadingTree: true,
  loadingRec: false,

  activePage: 'home',
  viewMode: 'scenario',
  selectedNodeId: null,
  selectedIntentCategory: null,
  selectedLogicTag: null,
  masteryFilter: 'all',
  playbackSpeed: 1.0,
  theme: 'porcelain-blue',
  settings: null,
  hasKeys: { llm: false, auxLlm: false, tts: false, stt: false },
  updateInfo: null,

  toasts: [],

  hydrate: async () => {
    set({ loadingTree: true })
    try {
      const [snap, map, settingsRes] = await Promise.all([
        api.getTree(),
        api.getScenarioMap(),
        api.getSettings(),
      ])
      const resolvedTheme = normalizeThemeId(settingsRes.settings.theme)
      applyThemeToDom(resolvedTheme)
      set({
        tree: snap.tree,
        intents: snap.intents,
        logicGroups: snap.logicGroups,
        scenarioMap: map,
        settings: { ...settingsRes.settings, theme: resolvedTheme },
        hasKeys: settingsRes.hasKeys,
        theme: resolvedTheme,
        loadingTree: false,
      })
      void get().checkUpdate()
      await get().refreshRecommendation(false)
    } catch (err) {
      set({ loadingTree: false })
      get().pushToast(err instanceof Error ? err.message : '加载本地数据失败', 'error')
    }
  },

  checkUpdate: async () => {
    const info = await checkForAppUpdate()
    set({ updateInfo: info })
    return info
  },

  applySnapshot: (snap) => {
    set({
      tree: snap.tree,
      intents: snap.intents,
      logicGroups: snap.logicGroups,
    })
  },

  refreshRecommendation: async (skipCurrent = false) => {
    const currentId = get().recommendation?.scenario.id
    const nextExcluded =
      skipCurrent && currentId
        ? Array.from(new Set([...get().excludedRecIds, currentId]))
        : get().excludedRecIds

    set({ loadingRec: true, excludedRecIds: nextExcluded })
    try {
      let res = await api.getRecommendation(nextExcluded)
      if (!res.recommendation && nextExcluded.length > 0) {
        // 如果全部跳过一轮，重置跳过列表重新推荐
        res = await api.getRecommendation([])
        set({ excludedRecIds: [] })
      }
      set({ recommendation: res.recommendation, loadingRec: false })
    } catch (err) {
      set({ loadingRec: false })
      get().pushToast(err instanceof Error ? err.message : '获取推荐失败', 'error')
    }
  },

  setActivePage: (page) =>
    set({
      activePage: page,
      ...(page === 'home' ? { selectedLogicTag: null } : {}),
    }),

  setViewMode: (mode) =>
    set({
      viewMode: mode,
      selectedLogicTag: null,
    }),

  selectNode: (nodeId) =>
    set({
      activePage: 'browse',
      viewMode: 'scenario',
      selectedNodeId: nodeId,
      selectedLogicTag: null,
    }),

  selectIntent: (category) =>
    set({
      activePage: 'browse',
      viewMode: 'intent',
      selectedIntentCategory: category,
      selectedLogicTag: null,
    }),

  selectLogicTag: (tag) =>
    set((s) => ({
      activePage: tag ? 'browse' : s.activePage,
      selectedLogicTag: tag,
    })),

  setMasteryFilter: (filter) => set({ masteryFilter: filter }),

  setPlaybackSpeed: (speed) => set({ playbackSpeed: speed }),

  setTheme: (theme) => {
    applyThemeToDom(theme)
    set({ theme })
  },

  reloadSettings: async () => {
    const res = await api.getSettings()
    const resolvedTheme = normalizeThemeId(res.settings.theme)
    applyThemeToDom(resolvedTheme)
    set({
      settings: { ...res.settings, theme: resolvedTheme },
      hasKeys: res.hasKeys,
      theme: resolvedTheme,
    })
  },

  pushToast: (message, tone = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    set((s) => ({ toasts: [...s.toasts, { id, tone, message }] }))
    setTimeout(() => {
      get().dismissToast(id)
    }, 3600)
  },

  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}))
