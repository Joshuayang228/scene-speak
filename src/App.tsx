import { useEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react'
import type { CaptureSuggestion, ExpressionItem, MapMicroScenario } from '../shared/types'
import { APP_ICONS } from './shared/icon-registry'
import { ExpressionCard } from './components/ExpressionCard'
import {
  ActionButton,
  EmptyState,
  IconButton,
  PopoverSurface,
  SegmentedControl,
  SurfaceCard,
  TextField,
} from 'mrcap-ui'
import {
  CaptureModal,
  LightUpScenarioModal,
  RefactorModal,
  ScenarioMapDrawer,
  SettingsModal,
} from './components/Modals'
import { VoiceCoachModal } from './components/VoiceCoachModal'
import {
  api,
  playSpeechText,
  startBackgroundKeepAlive,
  stopActiveAudio,
  stopBackgroundKeepAlive,
} from './services/api'
import {
  useAppStore,
  type PlaybackSpeed,
  type ViewMode,
} from './stores/app-store'

const HomeIcon = APP_ICONS.home
const ComposeIcon = APP_ICONS.compose
const MoreIcon = APP_ICONS.more
const SearchIcon = APP_ICONS.search
const CloseIcon = APP_ICONS.close
const MenuIcon = APP_ICONS.menu
const MicIcon = APP_ICONS.mic
const SettingsIcon = APP_ICONS.settings
const LoadingIcon = APP_ICONS.loading
const RefreshIcon = APP_ICONS.refresh
const ChevronRightIcon = APP_ICONS.chevronRight
const ChevronDownIcon = APP_ICONS.chevronDown

function getGreetingByHour(): string {
  const h = new Date().getHours()
  if (h < 6) return '夜深了'
  if (h < 12) return '早上好'
  if (h < 14) return '中午好'
  if (h < 18) return '下午好'
  return '晚上好'
}

export default function App() {
  const {
    tree,
    intents,
    scenarioMap,
    recommendation,
    loadingTree,
    loadingRec,
    activePage,
    viewMode,
    selectedNodeId,
    selectedIntentCategory,
    playbackSpeed,
    settings,
    hasKeys,
    updateInfo,
    toasts,
    hydrate,
    applySnapshot,
    refreshRecommendation,
    setActivePage,
    setViewMode,
    selectNode,
    selectIntent,
    setPlaybackSpeed,
    pushToast,
    dismissToast,
  } = useAppStore()

  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [expandedRootIds, setExpandedRootIds] = useState<Set<string>>(() => new Set())
  const [lightUpTargets, setLightUpTargets] = useState<MapMicroScenario[]>([])
  const [captureModalState, setCaptureModalState] = useState<{
    seed: string
    lockedScenario?: { nodeId: string; parentName: string; scenarioName: string }
  } | null>(null)
  const [refactorTarget, setRefactorTarget] = useState<{ id: string; name: string } | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [mapDrawerOpen, setMapDrawerOpen] = useState(false)
  const [coachOpen, setCoachOpen] = useState(false)

  // 全局搜索、仅看待巩固筛选与当前场景管理状态
  const [searchQuery, setSearchQuery] = useState('')
  const [onlyLearning, setOnlyLearning] = useState(false)
  const [sceneMenuOpen, setSceneMenuOpen] = useState(false)
  const [renamingNode, setRenamingNode] = useState(false)
  const [renameDraft, setRenameDraft] = useState('')
  const [confirmDeleteNode, setConfirmDeleteNode] = useState(false)

  // 首页内嵌输入状态（默认「开新场景」）
  const [homeMode, setHomeMode] = useState<'scenario' | 'sentence'>('scenario')
  const [homeInput, setHomeInput] = useState('')
  const [homeGenerating, setHomeGenerating] = useState(false)
  const [homeSaving, setHomeSaving] = useState(false)
  const [homeSuggestion, setHomeSuggestion] = useState<CaptureSuggestion | null>(null)
  const [homeParentName, setHomeParentName] = useState('')
  const [homeScenarioName, setHomeScenarioName] = useState('')

  // 盲听与连播状态（含当前高亮卡片 ID）
  const [blindMode, setBlindMode] = useState(false)
  const [playlistActive, setPlaylistActive] = useState(false)
  const [playingExprId, setPlayingExprId] = useState<string | null>(null)
  const playlistCancelRef = useRef(false)

  useEffect(() => {
    hydrate()
  }, [hydrate])

  const nodeMap = useMemo(() => new Map(tree.nodes.map((n) => [n.id, n])), [tree.nodes])

  const rootNodes = useMemo(
    () => tree.nodes.filter((n) => n.parentId === null).sort((a, b) => a.order - b.order),
    [tree.nodes],
  )

  const litMapIds = useMemo(
    () =>
      new Set(
        tree.nodes.map((n) => n.mapScenarioId).filter((id): id is string => Boolean(id)),
      ),
    [tree.nodes],
  )

  useEffect(() => {
    if (activePage === 'browse' && selectedNodeId) {
      let cur = nodeMap.get(selectedNodeId)
      while (cur?.parentId) {
        cur = nodeMap.get(cur.parentId)
      }
      if (cur) {
        const rootId = cur.id
        setExpandedRootIds((prev) => {
          if (prev.has(rootId)) return prev
          const next = new Set(prev)
          next.add(rootId)
          return next
        })
      }
    }
  }, [activePage, selectedNodeId, nodeMap])

  function toggleRootExpand(rootId: string) {
    setExpandedRootIds((prev) => {
      const next = new Set(prev)
      if (next.has(rootId)) next.delete(rootId)
      else next.add(rootId)
      return next
    })
  }

  /**
   * 收集某场景节点及其所有后代节点 ID（支持 2～3 层物理场景树）。
   * 保证整理分类拆出 3 级子场景后，选中父节点仍可查看并汇总整棵子树的表达。
   */
  function getSubtreeNodeIds(rootId: string): Set<string> {
    const ids = new Set<string>([rootId])
    const queue = [rootId]
    while (queue.length > 0) {
      const current = queue.shift()!
      for (const n of tree.nodes) {
        if (n.parentId === current && !ids.has(n.id)) {
          ids.add(n.id)
          queue.push(n.id)
        }
      }
    }
    return ids
  }

  function cyclePlaybackSpeed() {
    const next: PlaybackSpeed = playbackSpeed === 1.0 ? 0.8 : playbackSpeed === 0.8 ? 1.5 : 1.0
    setPlaybackSpeed(next)
  }

  function getScenarioPathLabel(scenarioNodeId: string): string {
    const node = nodeMap.get(scenarioNodeId)
    if (!node) return '未归类'
    if (!node.parentId) return node.name
    const parent = nodeMap.get(node.parentId)
    return parent ? `${parent.name} / ${node.name}` : node.name
  }

  const scopedExpressions = useMemo<ExpressionItem[]>(() => {
    if (viewMode === 'scenario' && selectedNodeId) {
      const subtreeIds = getSubtreeNodeIds(selectedNodeId)
      return tree.expressions.filter((e) => subtreeIds.has(e.scenarioNodeId))
    }
    if (viewMode === 'intent' && selectedIntentCategory) {
      return tree.expressions.filter((e) => e.intent?.category === selectedIntentCategory)
    }
    return []
  }, [tree.expressions, tree.nodes, viewMode, selectedNodeId, selectedIntentCategory])

  const hasMasteredInScope = useMemo(
    () => scopedExpressions.some((e) => e.mastery === 'mastered'),
    [scopedExpressions],
  )

  const visibleExpressions = useMemo<ExpressionItem[]>(() => {
    if (onlyLearning) {
      return scopedExpressions.filter((e) => e.mastery !== 'mastered')
    }
    return scopedExpressions
  }, [scopedExpressions, onlyLearning])

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return []
    return tree.expressions
      .filter(
        (e) =>
          e.primaryText.toLowerCase().includes(q) ||
          e.situation.toLowerCase().includes(q) ||
          e.variants.some((v) => v.text.toLowerCase().includes(q)),
      )
      .slice(0, 20)
  }, [searchQuery, tree.expressions])

  async function handleRenameActiveNode() {
    if (!selectedNodeId || !renameDraft.trim()) return
    try {
      const snap = await api.renameNode(selectedNodeId, renameDraft.trim())
      applySnapshot(snap)
      setRenamingNode(false)
      pushToast('已重命名场景', 'success')
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '重命名失败', 'error')
    }
  }

  async function handleDeleteActiveNode() {
    if (!selectedNodeId) return
    try {
      const snap = await api.deleteNode(selectedNodeId)
      applySnapshot(snap)
      setConfirmDeleteNode(false)
      setActivePage('home')
      pushToast('已删除场景', 'info')
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '删除场景失败', 'error')
    }
  }

  const activeScopeTitle = useMemo(() => {
    if (viewMode === 'intent') return selectedIntentCategory ?? '意图'
    if (selectedNodeId) return nodeMap.get(selectedNodeId)?.name ?? '场景'
    return '场景'
  }, [viewMode, selectedIntentCategory, selectedNodeId, nodeMap])

  function requireLlmKeyOrOpenSettings(): boolean {
    if (hasKeys.llm) return true
    pushToast('请先配置大模型 API Key', 'info')
    setSettingsOpen(true)
    return false
  }

  function handleRequestLightUp(scenarios: MapMicroScenario[]) {
    if (scenarios.length === 0) return
    if (!requireLlmKeyOrOpenSettings()) return
    setLightUpTargets(scenarios)
  }

  async function handleHomeSubmit() {
    const text = homeInput.trim()
    if (!requireLlmKeyOrOpenSettings()) return

    if (homeMode === 'scenario') {
      // 未手动输入时，直接采纳 placeholder 里的推荐场景并点亮学习
      if (!text) {
        if (recommendation) {
          setLightUpTargets([recommendation.scenario])
        }
        return
      }
      setLightUpTargets([
        {
          id: `custom-${Date.now()}`,
          categoryId: 'custom',
          categoryName: '自定义场景',
          name: text.slice(0, 18),
          description: text,
          priority: 2,
        },
      ])
      setHomeInput('')
      return
    }

    if (!text) return
    setHomeGenerating(true)
    try {
      const res = await api.captureThought(text)
      setHomeSuggestion(res.suggestion)
      setHomeParentName(res.suggestion.suggestedParentName)
      setHomeScenarioName(res.suggestion.suggestedScenarioName)
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '生成失败', 'error')
    } finally {
      setHomeGenerating(false)
    }
  }

  async function handleHomeCaptureSave() {
    if (!homeSuggestion) return
    setHomeSaving(true)
    try {
      const reuseExisting =
        homeSuggestion.existingScenarioNodeId &&
        homeScenarioName.trim() === homeSuggestion.suggestedScenarioName.trim()
      const snap = await api.addExpressionsBatch({
        parentName: homeParentName.trim() || homeSuggestion.suggestedParentName,
        scenarioName: homeScenarioName.trim() || homeSuggestion.suggestedScenarioName,
        existingScenarioNodeId: reuseExisting ? homeSuggestion.existingScenarioNodeId : null,
        drafts: [homeSuggestion.draft],
      })
      applySnapshot(snap)
      const targetNode = snap.tree.nodes.find(
        (n) => n.name === (homeScenarioName.trim() || homeSuggestion.suggestedScenarioName),
      )
      setHomeInput('')
      setHomeSuggestion(null)
      pushToast(`已收入「${homeScenarioName.trim()}」`, 'success')
      if (targetNode) {
        selectNode(targetNode.id)
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '收入失败', 'error')
    } finally {
      setHomeSaving(false)
    }
  }

  async function togglePlaylist() {
    if (playlistActive) {
      playlistCancelRef.current = true
      stopActiveAudio()
      void stopBackgroundKeepAlive()
      setPlaylistActive(false)
      setPlayingExprId(null)
      return
    }
    if (visibleExpressions.length === 0) {
      pushToast('当前范围暂无可播放表达', 'info')
      return
    }
    playlistCancelRef.current = false
    setPlaylistActive(true)
    void startBackgroundKeepAlive(`连播中 · ${activeScopeTitle}`)
    const pauseMs = blindMode ? 1800 : 700
    try {
      for (const expr of visibleExpressions) {
        if (playlistCancelRef.current) break
        setPlayingExprId(expr.id)
        await playSpeechText(expr.primaryText, playbackSpeed)
        if (playlistCancelRef.current) break
        await new Promise((r) => setTimeout(r, pauseMs))
      }
    } catch (err) {
      if (!playlistCancelRef.current) {
        pushToast(err instanceof Error ? err.message : '连播中断', 'error')
      }
    } finally {
      void stopBackgroundKeepAlive()
      setPlaylistActive(false)
      setPlayingExprId(null)
    }
  }

  function renderSidebarContent() {
    return (
      <div className="flex h-full flex-col">
        {/* 顶部主入口：仅桌面端展示（移动端已由页面右上角笔图标承接，避免抽屉内重复） */}
        <div className="hidden px-2.5 pt-3 pb-2 md:block">
          <button
            type="button"
            onClick={() => {
              setActivePage('home')
              setMobileNavOpen(false)
            }}
            className="flex w-full cursor-pointer items-center gap-2 rounded-[var(--radius-md)] px-2.5 py-2 text-left text-[length:var(--type-control)] transition-colors hover:bg-[var(--sidebar-hover)]"
            style={{
              backgroundColor: activePage === 'home' ? 'var(--sidebar-active)' : undefined,
              color: activePage === 'home' ? 'var(--accent-fg)' : 'var(--text-primary)',
              fontWeight: activePage === 'home' ? 500 : 400,
            }}
          >
            <HomeIcon size={15} />
            <span>首页</span>
          </button>
        </div>

        {/* 侧栏全局搜索：对齐 Foundation 语义边框与聚焦态，仅库内有表达时展示 */}
        {tree.expressions.length > 0 && (
          <div className="px-2.5 pt-3 pb-2 md:pt-0">
            <div
              className="flex items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--border-color)] px-2.5 transition-colors focus-within:border-[color-mix(in_srgb,var(--accent)_48%,var(--border-color))]"
              style={{
                backgroundColor: 'color-mix(in srgb, var(--card-bg) 82%, transparent)',
              }}
            >
              <SearchIcon size={14} className="shrink-0" style={{ color: 'var(--text-muted)' }} />
              <TextField
                appearance="embedded"
                value={searchQuery}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setSearchQuery(e.target.value)}
                placeholder="搜索表达..."
                aria-label="搜索已学表达"
                className="flex-1 py-1.5 text-[length:var(--type-control)]"
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="清空搜索"
                  onClick={() => setSearchQuery('')}
                  className="cursor-pointer p-0.5 transition-opacity hover:opacity-75"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <CloseIcon size={13} />
                </button>
              )}
            </div>
          </div>
        )}

        {/* 视角切换：对齐 Foundation SegmentedControl 轨道边框与选中态层级 */}
        {!searchQuery.trim() && (
        <div className={`px-2.5 pb-2 ${tree.expressions.length === 0 ? 'pt-3 md:pt-0' : ''}`}>
          <div
            role="group"
            aria-label="目录视角"
            className="grid grid-cols-2 rounded-[var(--radius-control)] border p-0.5"
            style={{
              borderColor: 'color-mix(in srgb, var(--border-color) 75%, transparent)',
              backgroundColor: 'color-mix(in srgb, var(--bg-tertiary) 85%, transparent)',
            }}
          >
            {(
              [
                { id: 'scenario', label: '按场景' },
                { id: 'intent', label: '按意图' },
              ] as const
            ).map((tab) => {
              const active = viewMode === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setViewMode(tab.id as ViewMode)}
                  className="cursor-pointer rounded-[8px] py-1.5 text-center text-[length:var(--type-control)] transition-all hover:text-[var(--text-primary)] sm:py-1 sm:text-[length:var(--type-caption)]"
                  style={{
                    backgroundColor: active ? 'var(--card-bg)' : 'transparent',
                    color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                    fontWeight: active ? 500 : 400,
                    boxShadow: active ? '0 1px 2px rgba(0,0,0,0.06)' : undefined,
                  }}
                >
                  {tab.label}
                </button>
              )
            })}
          </div>
        </div>
        )}

        {/* 目录列表：搜索态展示全局匹配结果，常规态展示 2～3 层物理场景树或意图投影 */}
        <div className="scrollbar-hover flex-1 overflow-y-auto px-2 pb-5 [mask-image:linear-gradient(to_bottom,black_calc(100%-18px),transparent)]">
          {searchQuery.trim() ? (
            searchResults.length === 0 ? (
              <div className="px-2.5 py-4 text-[length:var(--type-control)] sm:text-[length:var(--type-caption)]" style={{ color: 'var(--text-muted)' }}>
                未找到匹配的表达。
              </div>
            ) : (
              <div className="space-y-1 pt-1">
                {searchResults.map((expr) => (
                  <button
                    key={expr.id}
                    type="button"
                    onClick={() => {
                      selectNode(expr.scenarioNodeId)
                      setSearchQuery('')
                      setMobileNavOpen(false)
                    }}
                    className="flex w-full cursor-pointer flex-col gap-0.5 rounded-[var(--radius-md)] px-2.5 py-2 text-left transition-colors hover:bg-[var(--sidebar-hover)]"
                  >
                    <span className="truncate text-[length:var(--type-body)] font-medium sm:text-[length:var(--type-control)]" style={{ color: 'var(--text-primary)' }}>
                      {expr.primaryText}
                    </span>
                    <span className="truncate text-[length:var(--type-caption)] sm:text-[length:var(--type-meta)]" style={{ color: 'var(--text-muted)' }}>
                      {expr.situation} · {getScenarioPathLabel(expr.scenarioNodeId)}
                    </span>
                  </button>
                ))}
              </div>
            )
          ) : viewMode === 'scenario' ? (
            rootNodes.length === 0 ? (
              <div className="px-2.5 py-4 text-[length:var(--type-body)] leading-relaxed sm:text-[length:var(--type-caption)]" style={{ color: 'var(--text-muted)' }}>
                在首页点亮第一个场景后，你的场景目录会在这里生长。
              </div>
            ) : (
              <div className="space-y-0.5 pt-1">
                {rootNodes.map((root) => {
                  const children = tree.nodes
                    .filter((n) => n.parentId === root.id)
                    .sort((a, b) => a.order - b.order)
                  const isExpanded = expandedRootIds.has(root.id)
                  const rootSubtreeIds = getSubtreeNodeIds(root.id)
                  const rootExprs = tree.expressions.filter((e) =>
                    rootSubtreeIds.has(e.scenarioNodeId),
                  )
                  const rootMastered = rootExprs.filter((e) => e.mastery === 'mastered').length
                  const rootAllMastered =
                    rootExprs.length > 0 && rootMastered === rootExprs.length

                  return (
                    <div key={root.id}>
                      <button
                        type="button"
                        onClick={() => toggleRootExpand(root.id)}
                        className="flex w-full cursor-pointer items-center justify-between rounded-[var(--radius-md)] px-2 py-2.5 text-left text-[length:var(--type-title)] transition-colors hover:bg-[var(--sidebar-hover)] sm:py-2 sm:text-[length:var(--type-control)]"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          {isExpanded ? (
                            <ChevronDownIcon
                              size={13}
                              className="shrink-0"
                              style={{ color: 'var(--text-muted)' }}
                            />
                          ) : (
                            <ChevronRightIcon
                              size={13}
                              className="shrink-0"
                              style={{ color: 'var(--text-muted)' }}
                            />
                          )}
                          <span className="truncate font-medium">{root.name}</span>
                        </span>
                        <span
                          className="shrink-0 pl-2 text-[length:var(--type-meta)] tabular-nums"
                          style={{
                            color: rootAllMastered ? 'var(--success)' : 'var(--text-muted)',
                          }}
                        >
                          {rootMastered}/{rootExprs.length}
                        </span>
                      </button>

                      {isExpanded && (
                        <div className="mt-0.5 space-y-0.5 pl-4">
                          {children.map((child) => {
                            const grandchildren = tree.nodes
                              .filter((n) => n.parentId === child.id)
                              .sort((a, b) => a.order - b.order)
                            const childSubtreeIds = getSubtreeNodeIds(child.id)
                            const childExprs = tree.expressions.filter((e) =>
                              childSubtreeIds.has(e.scenarioNodeId),
                            )
                            const childMastered = childExprs.filter(
                              (e) => e.mastery === 'mastered',
                            ).length
                            const allMastered =
                              childExprs.length > 0 && childMastered === childExprs.length
                            const active =
                              activePage === 'browse' && selectedNodeId === child.id
                            return (
                              <div key={child.id}>
                                <button
                                  type="button"
                                  onClick={() => {
                                    selectNode(child.id)
                                    setMobileNavOpen(false)
                                  }}
                                  className="flex w-full cursor-pointer items-center justify-between rounded-[var(--radius-md)] px-2.5 py-2 text-left text-[length:var(--type-title)] transition-colors hover:bg-[var(--sidebar-hover)] sm:py-1.5 sm:text-[length:var(--type-control)]"
                                  style={{
                                    backgroundColor: active ? 'var(--sidebar-active)' : undefined,
                                    color: active ? 'var(--accent-fg)' : 'var(--text-secondary)',
                                    fontWeight: active ? 500 : 400,
                                  }}
                                >
                                  <span className="truncate">{child.name}</span>
                                  <span
                                    className="shrink-0 pl-2 text-[length:var(--type-meta)] tabular-nums"
                                    style={{
                                      color: allMastered ? 'var(--success)' : 'var(--text-muted)',
                                    }}
                                  >
                                    {childMastered}/{childExprs.length}
                                  </span>
                                </button>

                                {grandchildren.length > 0 && (
                                  <div className="mt-0.5 space-y-0.5 pl-3">
                                    {grandchildren.map((gc) => {
                                      const gcSubtreeIds = getSubtreeNodeIds(gc.id)
                                      const gcExprs = tree.expressions.filter((e) =>
                                        gcSubtreeIds.has(e.scenarioNodeId),
                                      )
                                      const gcMastered = gcExprs.filter(
                                        (e) => e.mastery === 'mastered',
                                      ).length
                                      const gcAllMastered =
                                        gcExprs.length > 0 && gcMastered === gcExprs.length
                                      const gcActive =
                                        activePage === 'browse' && selectedNodeId === gc.id
                                      return (
                                        <button
                                          key={gc.id}
                                          type="button"
                                          onClick={() => {
                                            selectNode(gc.id)
                                            setMobileNavOpen(false)
                                          }}
                                          className="flex w-full cursor-pointer items-center justify-between rounded-[var(--radius-md)] px-2.5 py-2 text-left text-[length:var(--type-body)] transition-colors hover:bg-[var(--sidebar-hover)] sm:py-1.5 sm:text-[length:var(--type-control)]"
                                          style={{
                                            backgroundColor: gcActive
                                              ? 'var(--sidebar-active)'
                                              : undefined,
                                            color: gcActive
                                              ? 'var(--accent-fg)'
                                              : 'var(--text-secondary)',
                                            fontWeight: gcActive ? 500 : 400,
                                          }}
                                        >
                                          <span className="truncate">{gc.name}</span>
                                          <span
                                            className="shrink-0 pl-2 text-[length:var(--type-meta)] tabular-nums"
                                            style={{
                                              color: gcAllMastered
                                                ? 'var(--success)'
                                                : 'var(--text-muted)',
                                            }}
                                          >
                                            {gcMastered}/{gcExprs.length}
                                          </span>
                                        </button>
                                      )
                                    })}
                                  </div>
                                )}
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )
          ) : intents.length === 0 ? (
            <div className="px-2.5 py-4 text-[length:var(--type-body)] leading-relaxed sm:text-[length:var(--type-caption)]" style={{ color: 'var(--text-muted)' }}>
              点亮场景后，带心理触发条件的表达会自动聚合于此。
            </div>
          ) : (
            <div className="mt-1 space-y-0.5">
              {intents.map((g) => {
                const active =
                  activePage === 'browse' && selectedIntentCategory === g.category
                return (
                  <button
                    key={g.category}
                    type="button"
                    onClick={() => {
                      selectIntent(g.category)
                      setMobileNavOpen(false)
                    }}
                    className="flex w-full cursor-pointer items-center justify-between rounded-[var(--radius-md)] px-2.5 py-2.5 text-left text-[length:var(--type-title)] transition-colors hover:bg-[var(--sidebar-hover)] sm:py-2 sm:text-[length:var(--type-control)]"
                    style={{
                      backgroundColor: active ? 'var(--sidebar-active)' : undefined,
                      color: active ? 'var(--accent-fg)' : 'var(--text-primary)',
                      fontWeight: active ? 500 : 400,
                    }}
                  >
                    <span className="truncate">{g.category}</span>
                    <span
                      className="shrink-0 pl-2 text-[length:var(--type-meta)] tabular-nums"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      {g.masteredCount}/{g.totalCount}
                    </span>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* 侧栏底：安静沉底的设置入口 */}
        <div className="px-2.5 py-2.5">
          <button
            type="button"
            onClick={() => {
              setSettingsOpen(true)
              setMobileNavOpen(false)
            }}
            className="flex w-full cursor-pointer items-center justify-between rounded-[var(--radius-md)] px-2.5 py-2.5 text-[length:var(--type-title)] transition-colors hover:bg-[var(--sidebar-hover)] sm:py-2 sm:text-[length:var(--type-control)]"
            style={{ color: 'var(--text-secondary)' }}
          >
            <span className="inline-flex items-center gap-2">
              <SettingsIcon size={17} />
              <span>设置</span>
            </span>
            {!hasKeys.llm ? (
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: 'var(--warning)' }}
              />
            ) : updateInfo ? (
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: 'var(--accent)' }}
                title={`发现新版本 v${updateInfo.version}`}
              />
            ) : null}
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col overflow-hidden md:flex-row">
      {/* 移动端极简顶栏：左上展开目录；进入场景/意图页时右上显示「开新场景」笔图标一键回首页 */}
      <div
        className="flex h-12 shrink-0 items-center justify-between px-3 md:hidden"
        style={{ zIndex: 'var(--z-sticky)' }}
      >
        <IconButton
          label="展开目录"
          size={40}
          onClick={() => setMobileNavOpen(true)}
          style={{ color: 'var(--text-secondary)' }}
        >
          <MenuIcon size={22} />
        </IconButton>

        {activePage !== 'home' && (
          <IconButton
            label="回到首页开新场景"
            title="回到首页"
            size={40}
            onClick={() => setActivePage('home')}
            style={{ color: 'var(--text-secondary)' }}
          >
            <ComposeIcon size={20} />
          </IconButton>
        )}
      </div>

      {/* 桌面端唯一左侧导航栏 */}
      <aside
        className="hidden w-60 shrink-0 border-r md:block"
        style={{
          backgroundColor: 'var(--sidebar-bg)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        {renderSidebarContent()}
      </aside>

      {/* 移动端侧栏抽屉（点击外部遮罩直接关闭，无需冗余 × 按钮） */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 flex backdrop-blur-xs md:hidden"
          style={{ zIndex: 'var(--z-drawer)', backgroundColor: 'rgba(0, 0, 0, 0.35)' }}
          onClick={() => setMobileNavOpen(false)}
        >
          <div
            className="h-full w-72 border-r shadow-xl"
            style={{
              backgroundColor: 'var(--sidebar-bg)',
              borderColor: 'var(--border-color)',
              paddingTop: 'env(safe-area-inset-top)',
              paddingBottom: 'env(safe-area-inset-bottom)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {renderSidebarContent()}
          </div>
        </div>
      )}

      {/* 右侧通透主画布 */}
      <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {activePage === 'home' ? (
          /* ================= 视野 A：首页（移动端重心偏上 1/3 消除 20:9 空荡感；桌面端居中呼吸感） ================= */
          <div className="scrollbar-stable flex-1 overflow-y-auto px-4 py-6 sm:px-10 sm:py-9">
            <div className="mx-auto flex min-h-full max-w-2xl flex-col justify-start space-y-6 pt-[14vh] pb-10 sm:justify-center sm:space-y-7 sm:pt-0">
            <h1
              className="text-center text-balance text-[25px] font-medium tracking-tight sm:text-[22px]"
              style={{ fontFamily: 'var(--font-display)', color: 'var(--text-primary)' }}
            >
              {getGreetingByHour()}，今天从哪个场景开口？
            </h1>

            {/* 唯一主输入盒：左上模式切换、右上参考地图；推荐场景双行占位 + 换一个/生成场景表达 */}
            <div className="space-y-3 sm:space-y-2.5">
              <div className="flex items-center justify-between px-0.5">
                <SegmentedControl
                  ariaLabel="输入模式" className="scene-mode"
                  value={homeMode}
                  onChange={(v) => {
                    setHomeMode(v as 'scenario' | 'sentence')
                    setHomeSuggestion(null)
                  }}
                  items={[
                    { id: 'scenario', label: '开新场景' },
                    { id: 'sentence', label: '记 1 句' },
                  ]}
                />

                <button
                  type="button"
                  onClick={() => setMapDrawerOpen(true)}
                  className="cursor-pointer py-1 text-[length:var(--type-body)] transition-opacity hover:opacity-80 sm:py-0 sm:text-[length:var(--type-caption)]"
                  style={{ color: 'var(--accent-fg)' }}
                >
                  参考地图
                </button>
              </div>

              <SurfaceCard
                padding="none"
                className="transition-colors focus-within:border-[color-mix(in_srgb,var(--accent)_48%,var(--border-color))]!"
              >
                <div className="relative px-4 pt-4 pb-1.5 sm:pt-3.5 sm:pb-1">
                  {homeMode === 'scenario' && recommendation && !homeInput && (
                    <>
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-x-4 top-4 select-none space-y-2 sm:top-3.5 sm:space-y-1.5"
                      >
                        <div
                          className="truncate pr-10 text-[length:var(--type-title)] leading-relaxed sm:pr-9 sm:text-[length:var(--type-body)]"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          推荐场景：{recommendation.scenario.categoryName} / {recommendation.scenario.name}
                        </div>
                        {(settings?.showRecommendationReason ?? true) && (
                          <div
                            className="line-clamp-2 text-[length:var(--type-title)] leading-relaxed sm:text-[length:var(--type-body)]"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            推荐理由：{recommendation.reason}
                          </div>
                        )}
                      </div>
                      <div className="absolute right-2.5 top-2.5">
                        <IconButton
                          label="换一个推荐场景"
                          title="换一个"
                          size={32}
                          disabled={loadingRec}
                          onClick={() => refreshRecommendation(true)}
                          style={{ color: 'var(--text-muted)' }}
                        >
                          <RefreshIcon size={17} className={loadingRec ? 'animate-spin' : ''} />
                        </IconButton>
                      </div>
                    </>
                  )}
                  <TextField
                    multiline
                    appearance="embedded"
                    rows={4}
                    aria-label={homeMode === 'scenario' ? '输入想学的新场景主题' : '输入想记录的句子'}
                    value={homeInput}
                    onChange={(e: ChangeEvent<HTMLTextAreaElement>) => setHomeInput(e.target.value)}
                    placeholder={
                      homeMode === 'scenario'
                        ? recommendation
                          ? ''
                          : '输入想学的新场景主题（如：去健身房跟老外搭话、聊最近试用的 AI 工具）...'
                        : '输入一句想说的中文（如：跟同事说这事我下午再看看）或喜欢的英文台词...'
                    }
                    className="block w-full resize-none text-[length:var(--type-title)] leading-relaxed sm:text-[length:var(--type-body)]"
                  />
                </div>

                {homeMode === 'sentence' && homeSuggestion && (
                  <div
                    className="mx-4 mb-2 space-y-3 rounded-[var(--radius-control)] border p-3.5 text-[length:var(--type-body)]"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      backgroundColor: 'var(--bg-primary)',
                    }}
                  >
                    <div className="grid grid-cols-2 gap-2.5">
                      <label className="space-y-1">
                        <span className="block text-[length:var(--type-meta)]" style={{ color: 'var(--text-muted)' }}>
                          大场景
                        </span>
                        <TextField
                          appearance="outlined"
                          value={homeParentName}
                          onChange={(e: ChangeEvent<HTMLInputElement>) =>
                            setHomeParentName(e.target.value)
                          }
                          className="w-full px-2.5 py-1.5"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="block text-[length:var(--type-meta)]" style={{ color: 'var(--text-muted)' }}>
                          子场景
                        </span>
                        <TextField
                          appearance="outlined"
                          value={homeScenarioName}
                          onChange={(e: ChangeEvent<HTMLInputElement>) =>
                            setHomeScenarioName(e.target.value)
                          }
                          className="w-full px-2.5 py-1.5"
                        />
                      </label>
                    </div>
                    <div className="text-[length:var(--type-caption)]" style={{ color: 'var(--text-secondary)' }}>
                      {homeSuggestion.draft.situation}
                    </div>
                    <div className="text-[length:var(--type-title)] font-medium">{homeSuggestion.draft.primaryText}</div>
                  </div>
                )}

                <div className="flex items-center justify-end gap-1.5 px-4 pb-3 pt-1">
                  {homeMode === 'sentence' && homeSuggestion ? (
                    <>
                      <ActionButton
                        variant="plain"
                        size="md"
                        onClick={() => setHomeSuggestion(null)}
                      >
                        清空
                      </ActionButton>
                      <ActionButton
                        size="md"
                        disabled={homeGenerating}
                        onClick={handleHomeSubmit}
                      >
                        {homeGenerating ? '生成中...' : '重新生成'}
                      </ActionButton>
                      <ActionButton
                        variant="solid"
                        tone="accent"
                        size="md"
                        disabled={homeSaving}
                        onClick={handleHomeCaptureSave}
                        className="gap-1.5"
                      >
                        {homeSaving && <LoadingIcon size={13} className="animate-spin" />}
                        <span>纳入场景</span>
                      </ActionButton>
                    </>
                  ) : (
                    <>
                      <ActionButton
                        size="md"
                        variant={
                          homeInput.trim() || (homeMode === 'scenario' && Boolean(recommendation))
                            ? 'solid'
                            : 'default'
                        }
                        tone={
                          homeInput.trim() || (homeMode === 'scenario' && Boolean(recommendation))
                            ? 'accent'
                            : 'neutral'
                        }
                        disabled={
                          homeGenerating ||
                          (homeMode === 'sentence'
                            ? !homeInput.trim()
                            : !homeInput.trim() && !recommendation)
                        }
                        onClick={handleHomeSubmit}
                        className="scene-submit h-10 gap-1.5 px-4 sm:h-8 sm:px-3"
                      >
                        {homeGenerating && <LoadingIcon size={13} className="animate-spin" />}
                        <span>{homeMode === 'scenario' ? '生成场景表达' : '生成表达并归类'}</span>
                      </ActionButton>
                    </>
                  )}
                </div>
              </SurfaceCard>
            </div>
          </div>
          </div>
        ) : (
          /* ================= 视野 B：场景 / 意图详情页（固定顶部 + 独立滚动卡片区） ================= */
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="scene-actions scene-toolbar shrink-0 px-4 pt-2 pb-4 sm:px-10 sm:pt-9 sm:pb-5">
              <div className="mx-auto max-w-3xl space-y-3">
              {/* 标题行：左标题 + 数量 + 场景重命名/删除 + 按需整理入口，右唯一主动作「语音对练」 */}
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  {renamingNode && viewMode === 'scenario' && selectedNodeId ? (
                    <div className="flex min-w-0 flex-1 items-center gap-1.5">
                      <TextField
                        appearance="outlined"
                        value={renameDraft}
                        onChange={(e: ChangeEvent<HTMLInputElement>) => setRenameDraft(e.target.value)}
                        onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
                          if (e.key === 'Enter') handleRenameActiveNode()
                          if (e.key === 'Escape') setRenamingNode(false)
                        }}
                        className="h-8 max-w-[200px] px-2.5 text-[length:var(--type-body)]"
                      />
                      <ActionButton size="sm" variant="solid" tone="accent" onClick={handleRenameActiveNode}>
                        保存
                      </ActionButton>
                      <ActionButton size="sm" variant="plain" onClick={() => setRenamingNode(false)}>
                        取消
                      </ActionButton>
                    </div>
                  ) : (
                    <>
                      <h1 className="truncate text-lg font-semibold">{activeScopeTitle}</h1>
                      <span
                        className="shrink-0 text-[length:var(--type-caption)] tabular-nums"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        {visibleExpressions.length}
                      </span>
                      {viewMode === 'scenario' && selectedNodeId && (
                        <div className="relative">
                          <IconButton
                            label="更多场景操作"
                            title="更多操作"
                            size={28}
                            onClick={() => {
                              setSceneMenuOpen((v) => !v)
                              setConfirmDeleteNode(false)
                            }}
                            style={{ color: 'var(--text-muted)' }}
                          >
                            <MoreIcon size={15} />
                          </IconButton>
                          {sceneMenuOpen && (
                            <>
                              <div
                                className="fixed inset-0"
                                style={{ zIndex: 'var(--z-popover)' }}
                                onClick={() => {
                                  setSceneMenuOpen(false)
                                  setConfirmDeleteNode(false)
                                }}
                              />
                              <PopoverSurface
                                open
                                className="scene-menu absolute left-0 top-8 min-w-[132px] p-1"
                                style={{ zIndex: 'calc(var(--z-popover) + 1)' }}
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSceneMenuOpen(false)
                                    setRenameDraft(activeScopeTitle)
                                    setRenamingNode(true)
                                  }}
                                  className="flex w-full cursor-pointer items-center rounded-[var(--radius-sm)] px-2.5 py-1.5 text-left text-[length:var(--type-control)] transition-colors hover:bg-[var(--hover-overlay)]"
                                  style={{ color: 'var(--text-primary)' }}
                                >
                                  重命名场景
                                </button>
                                {scopedExpressions.length >= 6 && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSceneMenuOpen(false)
                                      setRefactorTarget({
                                        id: selectedNodeId,
                                        name: nodeMap.get(selectedNodeId)?.name ?? '',
                                      })
                                    }}
                                    className="flex w-full cursor-pointer items-center rounded-[var(--radius-sm)] px-2.5 py-1.5 text-left text-[length:var(--type-control)] transition-colors hover:bg-[var(--hover-overlay)]"
                                    style={{ color: 'var(--text-primary)' }}
                                  >
                                    整理分类
                                  </button>
                                )}
                                {confirmDeleteNode ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSceneMenuOpen(false)
                                      handleDeleteActiveNode()
                                    }}
                                    className="flex w-full cursor-pointer items-center rounded-[var(--radius-sm)] px-2.5 py-1.5 text-left text-[length:var(--type-control)] font-medium transition-colors hover:bg-[var(--hover-overlay)]"
                                    style={{ color: 'var(--danger)' }}
                                  >
                                    确认删除？
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteNode(true)}
                                    className="flex w-full cursor-pointer items-center rounded-[var(--radius-sm)] px-2.5 py-1.5 text-left text-[length:var(--type-control)] transition-colors hover:bg-[var(--hover-overlay)]"
                                    style={{ color: 'var(--danger)' }}
                                  >
                                    删除场景
                                  </button>
                                )}
                              </PopoverSurface>
                            </>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>

                {visibleExpressions.length > 0 && (
                  <ActionButton
                    size="md"
                    variant="solid"
                    tone="accent"
                    onClick={() => setCoachOpen(true)}
                    className="shrink-0 gap-1.5"
                  >
                    <MicIcon size={13} />
                    <span>语音对练</span>
                  </ActionButton>
                )}
              </div>

              {/* 单行轻听练栏：高频 4 件（连播 / 循环倍速 / 盲听 / 仅看待巩固） */}
              {(visibleExpressions.length > 0 || onlyLearning) && (
                <div className="scene-listening flex flex-wrap items-center gap-2">
                  <ActionButton
                    size="md"
                    variant={playlistActive ? 'solid' : 'default'}
                    tone={playlistActive ? 'danger' : 'neutral'}
                    disabled={visibleExpressions.length === 0 && !playlistActive}
                    onClick={togglePlaylist}
                  >
                    {playlistActive ? '停止连播' : '连播'}
                  </ActionButton>

                  <ActionButton
                    size="md"
                    tone={playbackSpeed !== 1.0 ? 'accent' : 'neutral'}
                    onClick={cyclePlaybackSpeed}
                    title="点击切换语速（1x / 0.8x / 1.5x）"
                    className="tabular-nums"
                  >
                    {playbackSpeed}x
                  </ActionButton>

                  <ActionButton
                    size="md"
                    tone={blindMode ? 'accent' : 'neutral'}
                    onClick={() => setBlindMode((v) => !v)}
                  >
                    盲听
                  </ActionButton>

                  {(hasMasteredInScope || onlyLearning) && (
                    <ActionButton
                      size="md"
                      tone={onlyLearning ? 'accent' : 'neutral'}
                      onClick={() => setOnlyLearning((v) => !v)}
                    >
                      待巩固
                    </ActionButton>
                  )}
                </div>
              )}
              </div>
            </div>

            <div className="scrollbar-stable min-h-0 flex-1 overflow-y-auto px-4 pt-3 pb-16 [mask-image:linear-gradient(to_bottom,transparent,black_12px)] sm:px-10">
              <div className="mx-auto max-w-3xl">
            {loadingTree ? (
              <div className="py-12 text-center text-sm" style={{ color: 'var(--text-muted)' }}>
                加载本地场景库...
              </div>
            ) : visibleExpressions.length === 0 ? (
              <EmptyState
                className="scene-actions"
                title="当前场景暂无表达"
                description="可以回到首页点亮新场景，或随手记一条表达。"
                action={
                  <ActionButton
                    variant="solid"
                    tone="accent"
                    size="md"
                    onClick={() => setActivePage('home')}
                  >
                    回到首页
                  </ActionButton>
                }
              />
            ) : (
              <div className="space-y-3">
                {visibleExpressions.map((expr) => {
                  const isCrossScenarioView = viewMode === 'intent'
                  return (
                    <ExpressionCard
                      key={expr.id}
                      item={expr}
                      sourceScenarioLabel={
                        isCrossScenarioView ? getScenarioPathLabel(expr.scenarioNodeId) : null
                      }
                      blindMode={blindMode}
                      isActivePlaying={playingExprId === expr.id}
                    />
                  )
                })}

                {viewMode === 'scenario' && selectedNodeId && (
                  <button
                    type="button"
                    onClick={() => {
                      if (!requireLlmKeyOrOpenSettings()) return
                      const node = nodeMap.get(selectedNodeId)
                      if (!node) return
                      const parent = node.parentId ? nodeMap.get(node.parentId) : null
                      setCaptureModalState({
                        seed: '',
                        lockedScenario: {
                          nodeId: node.id,
                          parentName: parent ? parent.name : node.name,
                          scenarioName: node.name,
                        },
                      })
                    }}
                    className="flex w-full cursor-pointer items-center justify-center rounded-[var(--radius-card)] border border-dashed py-3 text-[length:var(--type-control)] transition-colors hover:bg-[var(--hover-overlay)]"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-muted)',
                    }}
                  >
                    + 补一句
                  </button>
                )}
              </div>
            )}
              </div>
            </div>
          </div>
        )}
      </main>

      {/* 弹窗集合 */}
      {lightUpTargets.length > 0 && (
        <LightUpScenarioModal
          scenarios={lightUpTargets}
          onClose={() => setLightUpTargets([])}
        />
      )}
      {captureModalState && (
        <CaptureModal
          initialInput={captureModalState.seed}
          lockedScenario={captureModalState.lockedScenario}
          onClose={() => setCaptureModalState(null)}
        />
      )}
      {refactorTarget && (
        <RefactorModal
          nodeId={refactorTarget.id}
          nodeName={refactorTarget.name}
          onClose={() => setRefactorTarget(null)}
        />
      )}
      {settingsOpen && <SettingsModal onClose={() => setSettingsOpen(false)} />}
      {mapDrawerOpen && scenarioMap && (
        <ScenarioMapDrawer
          map={scenarioMap}
          litMapIds={litMapIds}
          onConfirm={(scenarios) => {
            setMapDrawerOpen(false)
            handleRequestLightUp(scenarios)
          }}
          onClose={() => setMapDrawerOpen(false)}
        />
      )}
      {coachOpen && (
        <VoiceCoachModal
          scopeLabel={activeScopeTitle}
          expressions={visibleExpressions}
          onClose={() => setCoachOpen(false)}
          onSendGapToCapture={(seedText) => {
            setCoachOpen(false)
            if (requireLlmKeyOrOpenSettings()) setCaptureModalState({ seed: seedText })
          }}
        />
      )}

      {/* 应用内 Toast 提示 */}
      <div
        className="pointer-events-none fixed bottom-5 right-5 flex flex-col gap-2"
        style={{ zIndex: 'var(--z-toast)' }}
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            onClick={() => dismissToast(t.id)}
            className="pointer-events-auto cursor-pointer rounded-[var(--radius-control)] border px-4 py-2.5 text-xs font-medium shadow-lg"
            style={{
              backgroundColor: 'var(--card-bg)',
              borderColor:
                t.tone === 'error'
                  ? 'var(--danger)'
                  : t.tone === 'success'
                    ? 'var(--success)'
                    : 'var(--border-color)',
              color:
                t.tone === 'error'
                  ? 'var(--danger)'
                  : t.tone === 'success'
                    ? 'var(--success)'
                    : 'var(--text-primary)',
            }}
          >
            {t.message}
          </div>
        ))}
      </div>
    </div>
  )
}
