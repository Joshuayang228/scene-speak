import { useEffect, useState, type ChangeEvent } from 'react'
import {
  CEFR_INTENT_META,
  DIFF_LOGIC_TAGS,
  LOGIC_TAG_META,
  TARGET_LANGUAGES,
  TARGET_LANGUAGE_META,
  TreeStoreDataSchema,
  type AppSettings,
  type CaptureSuggestion,
  type ExtractCorpusResult,
  type GeneratedExpressionDraft,
  type MapMicroScenario,
  type RefactorPlan,
  type ScenarioMap,
  type TargetLanguage,
} from '../../shared/types'
import { api, exportJsonBackup, playSpeechText } from '../services/api'
import { APP_VERSION } from '../services/update-checker'
import { DESIGN_THEME_ASSETS } from '../shared/design-asset-registry'
import { APP_ICONS } from '../shared/icon-registry'
import {
  detectPresetIdFromBaseUrl,
  PROVIDER_PRESET_GROUPS,
  PROVIDER_PRESETS,
} from '../shared/provider-presets'
import { useAppStore } from '../stores/app-store'
import {
  ActionButton,
  IconButton,
  InlineNotice,
  ModalShell,
  SelectField,
  Switch,
  TextField,
} from './foundation'
import { SettingCard, SettingGroup, SettingRow } from './settings/SettingsFields'

const Check = APP_ICONS.check
const ChevronDown = APP_ICONS.chevronDown
const ChevronRight = APP_ICONS.chevronRight
const Loader2 = APP_ICONS.loading
const PlayIcon = APP_ICONS.playAudio
const Sparkles = APP_ICONS.recommend
const X = APP_ICONS.close

/* ======================== 点亮新场景确认弹窗（支持单场景与地图多选批量生成） ======================== */
export function LightUpScenarioModal({
  scenarios,
  onClose,
}: {
  scenarios: MapMicroScenario[]
  onClose: () => void
}) {
  const applySnapshot = useAppStore((s) => s.applySnapshot)
  const selectNode = useAppStore((s) => s.selectNode)
  const refreshRecommendation = useAppStore((s) => s.refreshRecommendation)
  const pushToast = useAppStore((s) => s.pushToast)

  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [batches, setBatches] = useState<
    { scenario: MapMicroScenario; drafts: GeneratedExpressionDraft[] }[]
  >([])
  const [selected, setSelected] = useState<Record<string, boolean>>({})
  const [playingKey, setPlayingKey] = useState<string | null>(null)

  async function handlePreviewAudio(key: string, text: string) {
    setPlayingKey(key)
    try {
      await playSpeechText(text, 1.0)
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '音频试听失败', 'error')
    } finally {
      setPlayingKey((curr) => (curr === key ? null : curr))
    }
  }

  useEffect(() => {
    let cancelled = false
    async function run() {
      setLoading(true)
      try {
        const settled = await Promise.allSettled(
          scenarios.map(async (sc) => {
            const res = await api.generateScenarioDrafts({
              categoryName: sc.categoryName,
              scenarioName: sc.name,
              description: sc.description,
            })
            return { scenario: sc, drafts: res.drafts }
          }),
        )
        if (cancelled) return
        const succeeded: { scenario: MapMicroScenario; drafts: GeneratedExpressionDraft[] }[] = []
        let failedCount = 0
        for (const item of settled) {
          if (item.status === 'fulfilled') {
            succeeded.push(item.value)
          } else {
            failedCount += 1
          }
        }
        if (succeeded.length === 0) {
          pushToast('生成表达失败，请检查模型配置后重试', 'error')
          onClose()
          return
        }
        if (failedCount > 0) {
          pushToast(`有 ${failedCount} 个场景生成失败，其余已就绪`, 'info')
        }
        setBatches(succeeded)
        const initSel: Record<string, boolean> = {}
        succeeded.forEach((b) => {
          b.drafts.forEach((_, idx) => {
            initSel[`${b.scenario.id}:${idx}`] = true
          })
        })
        setSelected(initSel)
      } catch (err) {
        if (!cancelled) {
          pushToast(err instanceof Error ? err.message : '生成表达失败', 'error')
          onClose()
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    run()
    return () => {
      cancelled = true
    }
  }, [scenarios, onClose, pushToast])

  async function handleConfirm() {
    const toSave = batches
      .map((b) => ({
        scenario: b.scenario,
        chosen: b.drafts.filter((_, idx) => selected[`${b.scenario.id}:${idx}`]),
      }))
      .filter((item) => item.chosen.length > 0)

    if (toSave.length === 0) {
      pushToast('请至少保留 1 条表达', 'info')
      return
    }
    setSaving(true)
    try {
      let lastSnap = null
      let totalExprs = 0
      for (const item of toSave) {
        lastSnap = await api.addExpressionsBatch({
          parentName: item.scenario.categoryName,
          scenarioName: item.scenario.name,
          description: item.scenario.description,
          mapScenarioId: item.scenario.id,
          drafts: item.chosen,
        })
        totalExprs += item.chosen.length
      }
      if (lastSnap) {
        applySnapshot(lastSnap)
        const firstSaved = toSave[0].scenario
        const targetNode = lastSnap.tree.nodes.find(
          (n) =>
            n.parentId !== null &&
            (n.mapScenarioId === firstSaved.id || n.name === firstSaved.name),
        )
        if (targetNode) {
          selectNode(targetNode.id)
        }
      }
      if (toSave.length === 1) {
        pushToast(`已点亮「${toSave[0].scenario.name}」，收入 ${totalExprs} 条表达`, 'success')
      } else {
        pushToast(`已点亮 ${toSave.length} 个场景，共收入 ${totalExprs} 条表达`, 'success')
      }
      await refreshRecommendation(false)
      onClose()
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '保存失败', 'error')
    } finally {
      setSaving(false)
    }
  }

  const single = scenarios.length === 1 ? scenarios[0] : null

  return (
    <ModalShell
      open
      onClose={onClose}
      ariaLabel={single ? `点亮场景 ${single.name}` : `批量点亮 ${scenarios.length} 个场景`}
      closeOnBackdrop={false}
      panelClassName="flex max-h-[85vh] max-w-xl flex-col overflow-hidden"
    >
      <div
        className="flex items-center justify-between border-b px-5 py-4"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div>
          {single ? (
            <>
              <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                {single.categoryName}
              </div>
              <h2 className="text-base font-semibold">{single.name}</h2>
            </>
          ) : (
            <>
              <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                参考地图多选
              </div>
              <h2 className="text-base font-semibold">批量点亮 {scenarios.length} 个场景</h2>
            </>
          )}
        </div>
        <IconButton label="关闭" size={32} onClick={onClose} style={{ color: 'var(--text-muted)' }}>
          <X size={16} />
        </IconButton>
      </div>

      <div className="scrollbar-stable flex-1 space-y-5 overflow-y-auto px-5 py-4">
        {loading ? (
          <div
            className="flex items-center justify-center gap-2 py-12 text-sm"
            style={{ color: 'var(--text-muted)' }}
          >
            <Loader2 size={16} className="animate-spin" />
            <span>
              {scenarios.length === 1
                ? '正在为该场景生成地道口语表达...'
                : `正在为 ${scenarios.length} 个场景并行生成地道口语表达...`}
            </span>
          </div>
        ) : (
          batches.map((batch) => (
            <div key={batch.scenario.id} className="space-y-2.5">
              {batches.length > 1 && (
                <div
                  className="text-[12px] font-medium"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {batch.scenario.categoryName} / {batch.scenario.name}
                </div>
              )}
              {batch.drafts.map((d, idx) => {
                const key = `${batch.scenario.id}:${idx}`
                const checked = Boolean(selected[key])
                return (
                  <div
                    key={key}
                    onClick={() => setSelected((s) => ({ ...s, [key]: !s[key] }))}
                    className="flex cursor-pointer items-center justify-between gap-3 rounded-[var(--radius-control)] border px-4 py-3.5 transition-colors"
                    style={{
                      borderColor: checked ? 'var(--accent)' : 'var(--border-subtle)',
                      backgroundColor: checked ? 'var(--accent-subtle)' : 'var(--bg-primary)',
                    }}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                        {d.situation}
                      </div>
                      <div className="mt-1 text-[15px] font-medium leading-snug">
                        {d.primaryText}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <IconButton
                        label="试听发音"
                        size={28}
                        disabled={playingKey !== null}
                        onClick={(e) => {
                          e.stopPropagation()
                          handlePreviewAudio(key, d.primaryText)
                        }}
                        style={{
                          background: 'var(--card-bg)',
                          color: 'var(--accent-fg)',
                        }}
                      >
                        {playingKey === key ? (
                          <Loader2 size={14} className="animate-spin" />
                        ) : (
                          <PlayIcon size={14} />
                        )}
                      </IconButton>

                      <div
                        className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded"
                        style={{
                          backgroundColor: checked
                            ? 'var(--accent-emphasis)'
                            : 'var(--bg-secondary)',
                          color: checked ? 'var(--bg-primary)' : 'transparent',
                        }}
                      >
                        <Check size={12} />
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          ))
        )}
      </div>

      <div
        className="flex items-center justify-end gap-2 border-t px-5 py-3.5"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <ActionButton variant="plain" size="md" onClick={onClose}>
          取消
        </ActionButton>
        <ActionButton
          variant="solid"
          tone="accent"
          size="md"
          disabled={loading || saving}
          onClick={handleConfirm}
          className="gap-1.5"
        >
          {saving && <Loader2 size={13} className="animate-spin" />}
          <span>收入场景</span>
        </ActionButton>
      </div>
    </ModalShell>
  )
}

/* ======================== 随时捕捉 / 素材嫁接弹窗 ======================== */
export function CaptureModal({
  initialInput = '',
  lockedScenario,
  onClose,
}: {
  initialInput?: string
  lockedScenario?: { nodeId: string; parentName: string; scenarioName: string }
  onClose: () => void
}) {
  const tree = useAppStore((s) => s.tree)
  const applySnapshot = useAppStore((s) => s.applySnapshot)
  const pushToast = useAppStore((s) => s.pushToast)

  const [inputText, setInputText] = useState(initialInput)
  const [generating, setGenerating] = useState(false)
  const [saving, setSaving] = useState(false)
  const [suggestion, setSuggestion] = useState<CaptureSuggestion | null>(null)
  const [parentName, setParentName] = useState(lockedScenario?.parentName ?? '')
  const [scenarioName, setScenarioName] = useState(lockedScenario?.scenarioName ?? '')

  async function handleAnalyze() {
    if (!inputText.trim()) return
    setGenerating(true)
    try {
      const promptInput = lockedScenario
        ? `（归属于场景「${lockedScenario.parentName} / ${lockedScenario.scenarioName}」）${inputText.trim()}`
        : inputText.trim()
      const res = await api.captureThought(promptInput)
      setSuggestion(res.suggestion)
      if (!lockedScenario) {
        setParentName(res.suggestion.suggestedParentName)
        setScenarioName(res.suggestion.suggestedScenarioName)
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '提炼失败', 'error')
    } finally {
      setGenerating(false)
    }
  }

  async function handleSave() {
    if (!suggestion) return
    setSaving(true)
    try {
      const targetNodeId = lockedScenario
        ? lockedScenario.nodeId
        : suggestion.existingScenarioNodeId &&
            scenarioName.trim() === suggestion.suggestedScenarioName.trim()
          ? suggestion.existingScenarioNodeId
          : null
      const snap = await api.addExpressionsBatch({
        parentName: parentName.trim() || suggestion.suggestedParentName,
        scenarioName: scenarioName.trim() || suggestion.suggestedScenarioName,
        existingScenarioNodeId: targetNodeId,
        drafts: [suggestion.draft],
      })
      applySnapshot(snap)
      pushToast(`已收入「${scenarioName.trim()}」`, 'success')
      onClose()
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '收入失败', 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <ModalShell
      open
      onClose={onClose}
      ariaLabel="记一条表达"
      closeOnBackdrop={false}
      panelClassName="flex max-h-[85vh] max-w-lg flex-col overflow-hidden"
    >
      <div
        className="flex items-center justify-between border-b px-5 py-4"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <h2 className="text-base font-semibold">
          {lockedScenario ? `补一句 · ${lockedScenario.scenarioName}` : '记一条表达'}
        </h2>
        <IconButton label="关闭" size={32} onClick={onClose} style={{ color: 'var(--text-muted)' }}>
          <X size={16} />
        </IconButton>
      </div>

      <div className="scrollbar-stable flex-1 space-y-4 overflow-y-auto px-5 py-4">
        <TextField
          multiline
          appearance="outlined"
          rows={3}
          value={inputText}
          onChange={(e: ChangeEvent<HTMLTextAreaElement>) => setInputText(e.target.value)}
          placeholder="输入想说的中文场景（如：跟同事说这事我下午再看看）或喜欢的英文台词..."
          className="w-full resize-none px-3 py-2.5 text-sm"
        />

        {suggestion && (
          <div
            className="space-y-3 rounded-[var(--radius-control)] border p-4 text-sm"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--bg-primary)',
            }}
          >
            <div className="grid grid-cols-2 gap-2.5">
              <label className="space-y-1">
                <span className="block text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  大场景
                </span>
                <TextField
                  appearance="outlined"
                  value={parentName}
                  onChange={(e: ChangeEvent<HTMLInputElement>) => setParentName(e.target.value)}
                  className="w-full px-2.5 py-1.5"
                />
              </label>
              <label className="space-y-1">
                <span className="block text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  子场景
                </span>
                <TextField
                  appearance="outlined"
                  value={scenarioName}
                  onChange={(e: ChangeEvent<HTMLInputElement>) => setScenarioName(e.target.value)}
                  className="w-full px-2.5 py-1.5"
                />
              </label>
            </div>
            <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              {suggestion.draft.situation}
            </div>
            <div className="font-medium">{suggestion.draft.primaryText}</div>
            {suggestion.draft.variants.length > 0 && (
              <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                备选：{suggestion.draft.variants.map((v) => v.text).join(' / ')}
              </div>
            )}
          </div>
        )}
      </div>

      <div
        className="flex items-center justify-end gap-2 border-t px-5 py-3.5"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <ActionButton variant="plain" size="md" onClick={onClose}>
          取消
        </ActionButton>
        {!suggestion ? (
          <ActionButton
            variant="solid"
            tone="accent"
            size="md"
            disabled={generating || !inputText.trim()}
            onClick={handleAnalyze}
            className="gap-1.5"
          >
            {generating ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
            <span>生成地道表达与归类</span>
          </ActionButton>
        ) : (
          <>
            <ActionButton size="md" disabled={generating} onClick={handleAnalyze}>
              {generating ? '重新生成中...' : '重新生成'}
            </ActionButton>
            <ActionButton
              variant="solid"
              tone="accent"
              size="md"
              disabled={saving}
              onClick={handleSave}
              className="gap-1.5"
            >
              {saving && <Loader2 size={13} className="animate-spin" />}
              <span>确认收入场景</span>
            </ActionButton>
          </>
        )}
      </div>
    </ModalShell>
  )
}

/* ======================== 树重构预览与确认弹窗 ======================== */
export function RefactorModal({
  nodeId,
  nodeName,
  onClose,
}: {
  nodeId: string
  nodeName: string
  onClose: () => void
}) {
  const tree = useAppStore((s) => s.tree)
  const applySnapshot = useAppStore((s) => s.applySnapshot)
  const pushToast = useAppStore((s) => s.pushToast)

  const [instruction, setInstruction] = useState('')
  const [loading, setLoading] = useState(false)
  const [applying, setApplying] = useState(false)
  const [plan, setPlan] = useState<RefactorPlan | null>(null)

  async function handlePreview() {
    setLoading(true)
    try {
      const res = await api.previewRefactor(nodeId, instruction)
      setPlan(res.plan)
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '生成整理方案失败', 'error')
    } finally {
      setLoading(false)
    }
  }

  async function handleApply() {
    if (!plan) return
    setApplying(true)
    try {
      const snap = await api.applyRefactor(plan)
      applySnapshot(snap)
      pushToast('已完成分类整理，音频与掌握状态均已保留', 'success')
      onClose()
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '应用整理方案失败', 'error')
    } finally {
      setApplying(false)
    }
  }

  return (
    <ModalShell
      open
      onClose={onClose}
      ariaLabel={`整理分类 ${nodeName}`}
      closeOnBackdrop={false}
      panelClassName="flex max-h-[85vh] max-w-lg flex-col overflow-hidden"
    >
      <div
        className="flex items-center justify-between border-b px-5 py-4"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <h2 className="text-base font-semibold">整理分类 · {nodeName}</h2>
        <IconButton label="关闭" size={32} onClick={onClose} style={{ color: 'var(--text-muted)' }}>
          <X size={16} />
        </IconButton>
      </div>

      <div className="scrollbar-stable flex-1 space-y-3 overflow-y-auto px-5 py-4">
        <TextField
          appearance="outlined"
          value={instruction}
          onChange={(e: ChangeEvent<HTMLInputElement>) => setInstruction(e.target.value)}
          placeholder="可选要求（如：把关于拒绝的表达单独拆成一个子场景）"
          className="w-full px-3 py-2"
        />
        <ActionButton
          variant="solid"
          tone="accent"
          size="md"
          disabled={loading}
          onClick={handlePreview}
          className="gap-1.5"
        >
          {loading && <Loader2 size={13} className="animate-spin" />}
          <span>生成整理预览</span>
        </ActionButton>

        {plan && (
          <div
            className="space-y-2 rounded-[var(--radius-control)] border p-3.5 text-xs"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--bg-primary)',
            }}
          >
            <div className="text-sm font-medium">{plan.summary}</div>
            <div className="space-y-1" style={{ color: 'var(--text-secondary)' }}>
              {plan.operations.map((op, idx) => {
                if (op.type === 'create_node') {
                  return <div key={idx}>新建子场景：{op.name}</div>
                }
                if (op.type === 'rename_node') {
                  const oldName = tree.nodes.find((n) => n.id === op.nodeId)?.name ?? '原场景'
                  return (
                    <div key={idx}>
                      重命名：{oldName} → {op.newName}
                    </div>
                  )
                }
                const exprText =
                  tree.expressions.find((e) => e.id === op.expressionId)?.primaryText ?? '该表达'
                const createdTarget = plan.operations.find(
                  (o) => o.type === 'create_node' && o.tempId === op.targetScenarioNodeId,
                )
                const targetName =
                  (createdTarget?.type === 'create_node' ? createdTarget.name : undefined) ??
                  tree.nodes.find((n) => n.id === op.targetScenarioNodeId)?.name ??
                  '目标场景'
                return (
                  <div key={idx}>
                    移入「{targetName}」：{exprText}
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </div>

      <div
        className="flex items-center justify-end gap-2 border-t px-5 py-3.5"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <ActionButton variant="plain" size="md" onClick={onClose}>
          取消
        </ActionButton>
        <ActionButton
          variant="solid"
          tone="accent"
          size="md"
          disabled={!plan || applying}
          onClick={handleApply}
          className="gap-1.5"
        >
          {applying && <Loader2 size={13} className="animate-spin" />}
          <span>确认应用</span>
        </ActionButton>
      </div>
    </ModalShell>
  )
}

/* ======================== 模型与语音设置弹窗（移植自 my-agent 设置页控件） ======================== */
export function SettingsModal({ onClose }: { onClose: () => void }) {
  const tree = useAppStore((s) => s.tree)
  const applySnapshot = useAppStore((s) => s.applySnapshot)
  const settings = useAppStore((s) => s.settings)
  const updateInfo = useAppStore((s) => s.updateInfo)
  const checkUpdate = useAppStore((s) => s.checkUpdate)
  const hydrate = useAppStore((s) => s.hydrate)
  const setActivePage = useAppStore((s) => s.setActivePage)
  const reloadSettings = useAppStore((s) => s.reloadSettings)
  const refreshRecommendation = useAppStore((s) => s.refreshRecommendation)
  const setTheme = useAppStore((s) => s.setTheme)
  const pushToast = useAppStore((s) => s.pushToast)

  const [form, setForm] = useState<AppSettings | null>(settings)
  const [saving, setSaving] = useState(false)
  const [checkingUpdate, setCheckingUpdate] = useState(false)
  const [testing, setTesting] = useState(false)
  const [fetchingModels, setFetchingModels] = useState(false)
  const [fetchedModels, setFetchedModels] = useState<string[]>([])
  const [testNotice, setTestNotice] = useState<{ tone: 'info' | 'danger'; text: string } | null>(
    null,
  )
  const [showVoiceAdvanced, setShowVoiceAdvanced] = useState(false)
  const [showMethodology, setShowMethodology] = useState(false)

  useEffect(() => {
    setForm(settings)
    if (
      settings &&
      (settings.tts.apiKey || settings.tts.baseUrl || settings.stt.apiKey || settings.stt.baseUrl)
    ) {
      setShowVoiceAdvanced(true)
    }
  }, [settings])

  if (!form) return null

  const currentPresetId = detectPresetIdFromBaseUrl(form.llm.baseUrl)
  const effectiveTtsBaseUrl = (form.tts.baseUrl || form.llm.baseUrl || '').toLowerCase()
  const isDeepSeekTts = effectiveTtsBaseUrl.includes('deepseek.com')

  function handlePresetChange(presetId: string) {
    if (!form) return
    const preset = PROVIDER_PRESETS.find((p) => p.id === presetId)
    if (!preset) return
    setTestNotice(null)
    setFetchedModels([])
    setForm({
      ...form,
      llm: {
        ...form.llm,
        provider: preset.provider,
        baseUrl: preset.baseUrl || form.llm.baseUrl,
        model: preset.defaultModel || form.llm.model,
      },
    })
  }

  async function handleFetchModels() {
    if (!form) return
    setFetchingModels(true)
    setTestNotice(null)
    try {
      const res = await api.fetchLlmModels(form)
      setFetchedModels(res.models)
      if (res.models.length === 0) {
        setTestNotice({ tone: 'info', text: '该接口未返回可用模型，请手动输入模型名称' })
      } else {
        if (!form.llm.model || !res.models.includes(form.llm.model)) {
          setForm({ ...form, llm: { ...form.llm, model: res.models[0] } })
        }
        setTestNotice({ tone: 'info', text: `已获取 ${res.models.length} 个可用模型` })
      }
    } catch (err) {
      setTestNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : '获取模型列表失败',
      })
    } finally {
      setFetchingModels(false)
    }
  }

  async function handleTestConnection() {
    if (!form) return
    setTesting(true)
    setTestNotice(null)
    try {
      const res = await api.testLlmConnection(form)
      setTestNotice({
        tone: 'info',
        text: `连接成功：${res.model}（耗时 ${res.latencyMs}ms）`,
      })
    } catch (err) {
      setTestNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : '连接测试失败',
      })
    } finally {
      setTesting(false)
    }
  }

  async function handleManualCheckUpdate() {
    setCheckingUpdate(true)
    try {
      const info = await checkUpdate()
      if (info) {
        pushToast(`发现新版本 v${info.version}`, 'info')
      } else {
        pushToast(`当前已是最新版本 v${APP_VERSION}`, 'success')
      }
    } finally {
      setCheckingUpdate(false)
    }
  }

  async function handleSave() {
    if (!form) return
    setSaving(true)
    const langChanged = (settings?.targetLanguage ?? 'en') !== (form.targetLanguage ?? 'en')
    try {
      await api.saveSettings(form)
      if (langChanged) {
        await hydrate()
        setActivePage('home')
        const label = TARGET_LANGUAGE_META[form.targetLanguage ?? 'en'].label
        pushToast(`已切换至「${label}」独立学习库`, 'success')
      } else {
        await reloadSettings()
        await refreshRecommendation(false)
        pushToast('配置已保存', 'success')
      }
      onClose()
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '保存设置失败', 'error')
    } finally {
      setSaving(false)
    }
  }

  async function handleExportBackup() {
    try {
      const lang = form?.targetLanguage ?? settings?.targetLanguage ?? 'en'
      const fileName = `scenespeak-backup-${lang}-${new Date().toISOString().slice(0, 10)}.json`
      await exportJsonBackup(fileName, JSON.stringify(tree, null, 2))
      pushToast('已导出场景库 JSON 备份', 'success')
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '导出备份失败', 'error')
    }
  }

  async function handleImportBackup(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const text = await file.text()
      const parsed = TreeStoreDataSchema.parse(JSON.parse(text))
      const snap = await api.importTree(parsed)
      applySnapshot(snap)
      await refreshRecommendation(false)
      pushToast(`已导入 ${parsed.expressions.length} 条表达`, 'success')
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '导入失败，请确认 JSON 备份格式正确', 'error')
    }
  }

  const fieldClass = 'mt-1.5 h-9 w-full px-3 text-[12.5px]'

  return (
    <ModalShell
      open
      onClose={onClose}
      ariaLabel="本地接口与外观设置"
      closeOnBackdrop={false}
      panelClassName="flex max-h-[88vh] max-w-xl flex-col overflow-hidden"
    >
      <div
        className="flex items-center justify-between border-b px-5 py-4"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <h2 className="text-base font-semibold">设置</h2>
        <IconButton label="关闭" size={32} onClick={onClose} style={{ color: 'var(--text-muted)' }}>
          <X size={16} />
        </IconButton>
      </div>

      <div className="scrollbar-stable flex-1 space-y-5 overflow-y-auto px-5 py-4">
        {updateInfo && (
          <InlineNotice tone="info">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="font-medium">发现新版本 v{updateInfo.version}</div>
                {updateInfo.notes && (
                  <div className="mt-0.5 text-[11.5px] opacity-85">{updateInfo.notes}</div>
                )}
              </div>
              <a
                href={updateInfo.downloadUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="shrink-0 rounded-[var(--radius-control)] px-2.5 py-1 text-[12px] font-medium transition-opacity hover:opacity-85"
                style={{
                  backgroundColor: 'var(--accent)',
                  color: '#fff',
                }}
              >
                下载更新
              </a>
            </div>
          </InlineNotice>
        )}

        {/* 外观与偏好 */}
        <SettingGroup title="外观与偏好">
          <SettingCard>
            <div className="space-y-4">
              <SettingRow label="界面主题">
                <div className="grid grid-cols-4 gap-1.5">
                  {DESIGN_THEME_ASSETS.map((t) => {
                    const active = form.theme === t.id
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          setForm({ ...form, theme: t.id })
                          setTheme(t.id)
                        }}
                        className="flex cursor-pointer items-center justify-center gap-1.5 rounded-[var(--radius-control)] border px-2.5 py-1.5 text-xs font-medium transition-colors"
                        style={{
                          borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                          backgroundColor: active ? 'var(--accent-subtle)' : 'var(--card-bg)',
                          color: active ? 'var(--accent-fg)' : 'var(--text-secondary)',
                        }}
                      >
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: t.representativeColor }}
                        />
                        <span>{t.labelZh}</span>
                      </button>
                    )
                  })}
                </div>
              </SettingRow>

              <div className="border-t pt-3.5" style={{ borderColor: 'var(--border-subtle)' }}>
                <SettingRow label="学习语种">
                  <SelectField
                    aria-label="学习语种"
                    value={form.targetLanguage ?? 'en'}
                    onChange={(e) =>
                      setForm({ ...form, targetLanguage: e.target.value as TargetLanguage })
                    }
                    className="h-8 w-40 px-2.5 text-[12px]"
                  >
                    {TARGET_LANGUAGES.map((code) => (
                      <option key={code} value={code}>
                        {TARGET_LANGUAGE_META[code].label} · {TARGET_LANGUAGE_META[code].nativeLabel}
                      </option>
                    ))}
                  </SelectField>
                </SettingRow>
              </div>

              <div className="border-t pt-3.5" style={{ borderColor: 'var(--border-subtle)' }}>
                <SettingRow label="首页展示推荐理由">
                  <Switch
                    checked={form.showRecommendationReason ?? true}
                    onChange={(checked) =>
                      setForm({ ...form, showRecommendationReason: checked })
                    }
                    label="首页展示推荐理由"
                  />
                </SettingRow>
              </div>

              <div className="border-t pt-3.5" style={{ borderColor: 'var(--border-subtle)' }}>
                <SettingRow label="本地数据备份">
                  <div className="flex items-center gap-1.5">
                    <ActionButton onClick={handleExportBackup}>导出 JSON</ActionButton>
                    <label className="inline-flex cursor-pointer items-center rounded-[var(--radius-control)] border px-2.5 py-1 text-[12px] font-medium transition-colors hover:bg-[var(--hover-overlay)]"
                      style={{
                        borderColor: 'var(--border-subtle)',
                        backgroundColor: 'var(--card-bg)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      <span>导入 JSON</span>
                      <input
                        type="file"
                        accept="application/json,.json"
                        onChange={handleImportBackup}
                        className="hidden"
                      />
                    </label>
                  </div>
                </SettingRow>
              </div>
            </div>
          </SettingCard>
        </SettingGroup>

        {/* 模型连接（复用 my-agent 服务商预设 SelectField + 连通性测试） */}
        <SettingGroup
          title="模型连接"
          action={
            <ActionButton
              disabled={testing}
              onClick={handleTestConnection}
              className="gap-1.5"
            >
              {testing && <Loader2 size={12} className="animate-spin" />}
              <span>测试连接</span>
            </ActionButton>
          }
        >
          <SettingCard>
            <div className="space-y-3.5">
              <label className="block min-w-0 text-[12px]" style={{ color: 'var(--text-muted)' }}>
                服务商预设
                <SelectField
                  aria-label="服务商预设"
                  value={currentPresetId}
                  onChange={(e) => handlePresetChange(e.target.value)}
                  className={fieldClass}
                >
                  {PROVIDER_PRESET_GROUPS.map((group) => (
                    <optgroup key={group} label={group}>
                      {PROVIDER_PRESETS.filter((p) => p.group === group).map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </SelectField>
              </label>

              <label className="block min-w-0 text-[12px]" style={{ color: 'var(--text-muted)' }}>
                Base URL
                <TextField
                  appearance="outlined"
                  value={form.llm.baseUrl}
                  onChange={(e: ChangeEvent<HTMLInputElement>) =>
                    setForm({ ...form, llm: { ...form.llm, baseUrl: e.target.value } })
                  }
                  placeholder="https://api.deepseek.com/v1"
                  className={fieldClass}
                />
              </label>

              <label className="block min-w-0 text-[12px]" style={{ color: 'var(--text-muted)' }}>
                API Key
                <TextField
                  appearance="outlined"
                  type="password"
                  autoComplete="off"
                  value={form.llm.apiKey}
                  onChange={(e: ChangeEvent<HTMLInputElement>) =>
                    setForm({ ...form, llm: { ...form.llm, apiKey: e.target.value } })
                  }
                  placeholder="留空则保留原密钥"
                  className={fieldClass}
                />
              </label>

              <div className="min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                    模型名称
                  </span>
                  <ActionButton
                    disabled={fetchingModels}
                    onClick={handleFetchModels}
                    className="gap-1.5"
                  >
                    {fetchingModels && <Loader2 size={12} className="animate-spin" />}
                    <span>获取模型</span>
                  </ActionButton>
                </div>

                {fetchedModels.length > 0 ? (
                  <SelectField
                    aria-label="选择模型"
                    value={fetchedModels.includes(form.llm.model) ? form.llm.model : fetchedModels[0]}
                    onChange={(e) =>
                      setForm({ ...form, llm: { ...form.llm, model: e.target.value } })
                    }
                    className={fieldClass}
                  >
                    {fetchedModels.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </SelectField>
                ) : (
                  <TextField
                    appearance="outlined"
                    aria-label="模型名称"
                    value={form.llm.model}
                    onChange={(e: ChangeEvent<HTMLInputElement>) =>
                      setForm({ ...form, llm: { ...form.llm, model: e.target.value } })
                    }
                    placeholder="deepseek-flash / gpt-4o-mini"
                    className={fieldClass}
                  />
                )}
              </div>
            </div>

            {testNotice && (
              <div className="mt-3">
                <InlineNotice tone={testNotice.tone}>{testNotice.text}</InlineNotice>
              </div>
            )}
          </SettingCard>
        </SettingGroup>

        {/* 语音设置：按当前 TTS 服务商展示音色，并折叠独立的 TTS / STT 端点覆盖 */}
        <SettingGroup title="语音设置（默认复用上方模型连接）">
          <SettingCard noPadding>
            <div className="px-4 py-3.5">
              <SettingRow label="发音音色">
                {isDeepSeekTts ? (
                  <div className="flex gap-1.5">
                    {(
                      [
                        { id: 'stella', label: '海星 · 女声' },
                        { id: 'tide', label: '暗潮 · 男声' },
                      ] as const
                    ).map((v) => {
                      const active = (form.tts.voice || 'stella') === v.id
                      return (
                        <ActionButton
                          key={v.id}
                          tone={active ? 'accent' : 'neutral'}
                          onClick={() => setForm({ ...form, tts: { ...form.tts, voice: v.id } })}
                        >
                          {v.label}
                        </ActionButton>
                      )
                    })}
                  </div>
                ) : (
                  <TextField
                    appearance="outlined"
                    aria-label="TTS 音色"
                    value={form.tts.voice}
                    onChange={(e: ChangeEvent<HTMLInputElement>) =>
                      setForm({ ...form, tts: { ...form.tts, voice: e.target.value } })
                    }
                    placeholder="alloy / nova"
                    className="h-8 w-36 px-2.5 text-[12px]"
                  />
                )}
              </SettingRow>
            </div>

            <button
              type="button"
              onClick={() => setShowVoiceAdvanced((v) => !v)}
              className="flex w-full cursor-pointer items-center justify-between border-t px-4 py-3 text-xs font-medium"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
            >
              <span>展开配置独立的 TTS / STT 地址与密钥</span>
              {showVoiceAdvanced ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>

            {showVoiceAdvanced && (
              <div
                className="space-y-4 border-t p-4"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="min-w-0 text-[12px] sm:col-span-2" style={{ color: 'var(--text-muted)' }}>
                    TTS Base URL
                    <TextField
                      appearance="outlined"
                      value={form.tts.baseUrl}
                      onChange={(e: ChangeEvent<HTMLInputElement>) =>
                        setForm({ ...form, tts: { ...form.tts, baseUrl: e.target.value } })
                      }
                      placeholder="留空复用模型连接"
                      className={fieldClass}
                    />
                  </label>
                  <label className="min-w-0 text-[12px]" style={{ color: 'var(--text-muted)' }}>
                    TTS Model
                    <TextField
                      appearance="outlined"
                      value={form.tts.model}
                      onChange={(e: ChangeEvent<HTMLInputElement>) =>
                        setForm({ ...form, tts: { ...form.tts, model: e.target.value } })
                      }
                      className={fieldClass}
                    />
                  </label>
                  <label className="min-w-0 text-[12px]" style={{ color: 'var(--text-muted)' }}>
                    TTS Voice
                    <TextField
                      appearance="outlined"
                      value={form.tts.voice}
                      onChange={(e: ChangeEvent<HTMLInputElement>) =>
                        setForm({ ...form, tts: { ...form.tts, voice: e.target.value } })
                      }
                      className={fieldClass}
                    />
                  </label>
                  <label className="min-w-0 text-[12px] sm:col-span-2" style={{ color: 'var(--text-muted)' }}>
                    TTS API Key
                    <TextField
                      appearance="outlined"
                      type="password"
                      value={form.tts.apiKey}
                      onChange={(e: ChangeEvent<HTMLInputElement>) =>
                        setForm({ ...form, tts: { ...form.tts, apiKey: e.target.value } })
                      }
                      placeholder="留空复用主 Key"
                      className={fieldClass}
                    />
                  </label>
                </div>

                <div
                  className="grid gap-3 border-t pt-4 sm:grid-cols-2"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <label className="min-w-0 text-[12px] sm:col-span-2" style={{ color: 'var(--text-muted)' }}>
                    STT Base URL
                    <TextField
                      appearance="outlined"
                      value={form.stt.baseUrl}
                      onChange={(e: ChangeEvent<HTMLInputElement>) =>
                        setForm({ ...form, stt: { ...form.stt, baseUrl: e.target.value } })
                      }
                      placeholder="留空复用模型连接"
                      className={fieldClass}
                    />
                  </label>
                  <label className="min-w-0 text-[12px]" style={{ color: 'var(--text-muted)' }}>
                    STT Model
                    <TextField
                      appearance="outlined"
                      value={form.stt.model}
                      onChange={(e: ChangeEvent<HTMLInputElement>) =>
                        setForm({ ...form, stt: { ...form.stt, model: e.target.value } })
                      }
                      className={fieldClass}
                    />
                  </label>
                  <label className="min-w-0 text-[12px]" style={{ color: 'var(--text-muted)' }}>
                    STT API Key
                    <TextField
                      appearance="outlined"
                      type="password"
                      value={form.stt.apiKey}
                      onChange={(e: ChangeEvent<HTMLInputElement>) =>
                        setForm({ ...form, stt: { ...form.stt, apiKey: e.target.value } })
                      }
                      placeholder="留空复用主 Key"
                      className={fieldClass}
                    />
                  </label>
                </div>
              </div>
            )}
          </SettingCard>
        </SettingGroup>

        {/* 学习体系与科学依据（默认折叠，单一事实源直读 CEFR 与英汉对比语言学常量） */}
        <SettingGroup title="学习体系与科学依据">
          <SettingCard noPadding>
            <button
              type="button"
              onClick={() => setShowMethodology((v) => !v)}
              className="flex w-full cursor-pointer items-center justify-between px-4 py-3 text-xs font-medium"
              style={{ color: 'var(--text-secondary)' }}
            >
              <span>查看场景、意图与中英差异 6 标签的理论出处</span>
              {showMethodology ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>

            {showMethodology && (
              <div
                className="space-y-4 border-t p-4 text-[12px] leading-relaxed"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
              >
                <div className="space-y-1">
                  <div className="font-medium" style={{ color: 'var(--text-primary)' }}>
                    1. 场景地图 · CEFR 成人生活域
                  </div>
                  <p>
                    依据欧洲委员会 CEFR（Common European Framework of Reference）的个人（Personal）、公共（Public）、职场（Occupational）三大生活域与核心生活主题，划分 4 组 22 个高频场合；学习方法基于词块法（Lexical Approach）与产出/接受性知识分离（1 首选管说 + N 备选管听）。
                  </p>
                </div>

                <div className="space-y-1.5">
                  <div className="font-medium" style={{ color: 'var(--text-primary)' }}>
                    2. 意图归类 · CEFR《Threshold 1990》6 大交际功能
                  </div>
                  <div className="space-y-1">
                    {CEFR_INTENT_META.map((item) => (
                      <div key={item.category}>
                        <span className="font-medium" style={{ color: 'var(--text-primary)' }}>
                          {item.category}
                        </span>
                        <span style={{ color: 'var(--text-muted)' }}>（{item.officialEn}）</span>
                        <span>：{item.description}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="font-medium" style={{ color: 'var(--text-primary)' }}>
                    3. 中英思维差异 6 标签 · 英汉对比语言学精选
                  </div>
                  <div className="space-y-1.5">
                    {DIFF_LOGIC_TAGS.map((tag) => {
                      const meta = LOGIC_TAG_META[tag]
                      return (
                        <div key={tag}>
                          <div>
                            <span className="font-medium" style={{ color: 'var(--accent-fg)' }}>
                              {meta.tag}
                            </span>
                            <span style={{ color: 'var(--text-muted)' }}> · {meta.basis}</span>
                          </div>
                          <div>
                            {meta.shortHint}（例：{meta.example}）
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              </div>
            )}
          </SettingCard>
        </SettingGroup>
      </div>

      <div
        className="flex items-center justify-between gap-2 border-t px-5 py-3.5"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-2 text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
          <span className="tabular-nums">v{APP_VERSION}</span>
          <button
            type="button"
            disabled={checkingUpdate}
            onClick={handleManualCheckUpdate}
            className="cursor-pointer transition-opacity hover:opacity-80 disabled:opacity-50"
            style={{ color: 'var(--accent-fg)' }}
          >
            {checkingUpdate ? '检查中...' : '检查更新'}
          </button>
        </div>
        <div className="flex items-center gap-2">
          <ActionButton variant="plain" size="md" onClick={onClose}>
            取消
          </ActionButton>
          <ActionButton
            variant="solid"
            tone="accent"
            size="md"
            disabled={saving}
            onClick={handleSave}
            className="gap-1.5"
          >
            {saving && <Loader2 size={13} className="animate-spin" />}
            <span>保存</span>
          </ActionButton>
        </div>
      </div>
    </ModalShell>
  )
}

/* ======================== 全览场景参考地图（大屏多选胶囊矩阵 + 底部确认加入并生成） ======================== */
export function ScenarioMapDrawer({
  map,
  litMapIds,
  onConfirm,
  onClose,
}: {
  map: ScenarioMap
  litMapIds: Set<string>
  onConfirm: (scenarios: MapMicroScenario[]) => void
  onClose: () => void
}) {
  const [selectedMap, setSelectedMap] = useState<Map<string, MapMicroScenario>>(() => new Map())

  const totalCount = map.categories.reduce((acc, c) => acc + c.scenarios.length, 0)
  const totalLit = map.categories.reduce(
    (acc, c) => acc + c.scenarios.filter((sc) => litMapIds.has(sc.id)).length,
    0,
  )
  const selectedList = Array.from(selectedMap.values())

  function togglePick(sc: MapMicroScenario) {
    setSelectedMap((prev) => {
      const next = new Map(prev)
      if (next.has(sc.id)) next.delete(sc.id)
      else next.set(sc.id, sc)
      return next
    })
  }

  return (
    <ModalShell
      open
      onClose={onClose}
      ariaLabel="参考地图"
      panelClassName="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden"
    >
      <div
        className="flex items-center justify-between border-b px-6 py-4"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-baseline gap-2.5">
          <h2 className="text-[16px] font-semibold" style={{ color: 'var(--text-primary)' }}>
            参考地图
          </h2>
          <span className="text-[12px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
            已点亮 {totalLit}/{totalCount}
          </span>
        </div>
        <IconButton label="关闭" size={32} onClick={onClose} style={{ color: 'var(--text-muted)' }}>
          <X size={16} />
        </IconButton>
      </div>

      <div className="scrollbar-stable flex-1 space-y-6 overflow-y-auto px-6 py-5">
        {map.categories.map((cat) => {
          const litCount = cat.scenarios.filter((sc) => litMapIds.has(sc.id)).length
          return (
            <section key={cat.id} className="space-y-2.5">
              <div className="flex items-baseline gap-2">
                <h3 className="text-[13px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                  {cat.name}
                </h3>
                <span
                  className="text-[11px] tabular-nums"
                  style={{ color: litCount > 0 ? 'var(--success)' : 'var(--text-muted)' }}
                >
                  {litCount}/{cat.scenarios.length}
                </span>
              </div>

              <div className="flex flex-wrap gap-2">
                {cat.scenarios.map((sc) => {
                  const isLit = litMapIds.has(sc.id)
                  const isSelected = selectedMap.has(sc.id)
                  return (
                    <button
                      key={sc.id}
                      type="button"
                      disabled={isLit}
                      aria-pressed={isSelected}
                      onClick={() =>
                        togglePick({
                          id: sc.id,
                          categoryId: cat.id,
                          categoryName: cat.name,
                          name: sc.name,
                          description: sc.description,
                          priority: sc.priority,
                        })
                      }
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-[var(--radius-md)] border px-3.5 py-2 text-[13px] transition-colors hover:border-[var(--accent)] disabled:cursor-default disabled:hover:border-[var(--border-subtle)]"
                      style={{
                        borderColor: isSelected ? 'var(--accent)' : 'var(--border-subtle)',
                        backgroundColor: isLit
                          ? 'var(--bg-secondary)'
                          : isSelected
                            ? 'var(--accent-subtle)'
                            : 'var(--card-bg)',
                        color: isLit
                          ? 'var(--text-muted)'
                          : isSelected
                            ? 'var(--accent-fg)'
                            : 'var(--text-primary)',
                        fontWeight: isSelected ? 500 : 400,
                      }}
                    >
                      <span>{sc.name}</span>
                    </button>
                  )
                })}
              </div>
            </section>
          )
        })}
      </div>

      <div className="flex items-center justify-end px-6 pb-4 pt-2">
        <ActionButton
          variant="solid"
          tone="accent"
          size="md"
          disabled={selectedList.length === 0}
          onClick={() => onConfirm(selectedList)}
        >
          {selectedList.length > 0 ? `加入并生成（${selectedList.length}）` : '加入并生成'}
        </ActionButton>
      </div>
    </ModalShell>
  )
}

/* ==================== 外部语料批量导入弹窗 ==================== */

export function CorpusImportModal({
  onClose,
  onImported,
}: {
  onClose: () => void
  onImported: (nodeId: string) => void
}) {
  const applySnapshot = useAppStore((s) => s.applySnapshot)
  const pushToast = useAppStore((s) => s.pushToast)

  const [corpusText, setCorpusText] = useState('')
  const [extracting, setExtracting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [result, setResult] = useState<ExtractCorpusResult | null>(null)
  const [parentName, setParentName] = useState('')
  const [scenarioName, setScenarioName] = useState('')
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [playingIdx, setPlayingIdx] = useState<number | null>(null)

  async function handleExtract() {
    if (!corpusText.trim()) return
    setExtracting(true)
    try {
      const res = await api.extractCorpus(corpusText.trim())
      setResult(res.result)
      setParentName(res.result.suggestedParentName)
      setScenarioName(res.result.suggestedScenarioName)
      setSelected(new Set(res.result.drafts.map((_, i) => i)))
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '提炼失败，请稍后重试', 'error')
    } finally {
      setExtracting(false)
    }
  }

  async function handlePreviewPlay(idx: number, text: string) {
    setPlayingIdx(idx)
    try {
      await playSpeechText(text, 1.0)
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '试听失败', 'error')
    } finally {
      setPlayingIdx((curr) => (curr === idx ? null : curr))
    }
  }

  async function handleSave() {
    if (!result) return
    const chosen = result.drafts.filter((_, i) => selected.has(i))
    if (chosen.length === 0) return
    setSaving(true)
    try {
      const reuseExisting =
        result.existingScenarioNodeId &&
        scenarioName.trim() === result.suggestedScenarioName.trim()
      const snap = await api.addExpressionsBatch({
        parentName: parentName.trim() || result.suggestedParentName,
        scenarioName: scenarioName.trim() || result.suggestedScenarioName,
        existingScenarioNodeId: reuseExisting ? result.existingScenarioNodeId : null,
        drafts: chosen,
      })
      applySnapshot(snap)
      const targetNode = snap.tree.nodes.find(
        (n) => n.name === (scenarioName.trim() || result.suggestedScenarioName),
      )
      pushToast(`已导入 ${chosen.length} 条表达`, 'success')
      onClose()
      if (targetNode) onImported(targetNode.id)
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '导入失败', 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <ModalShell
      open
      onClose={onClose}
      ariaLabel="外部语料批量导入"
      panelClassName="flex max-h-[86vh] max-w-2xl flex-col overflow-hidden"
    >
      <div
        className="flex items-center justify-between border-b px-6 py-4"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <h2 className="text-[16px] font-semibold">导入语料</h2>
        <IconButton label="关闭" size={32} onClick={onClose} style={{ color: 'var(--text-muted)' }}>
          <X size={16} />
        </IconButton>
      </div>

      <div className="scrollbar-stable flex-1 space-y-4 overflow-y-auto px-6 py-4">
        {!result ? (
          <div className="space-y-3">
            <p className="text-[13px]" style={{ color: 'var(--text-secondary)' }}>
              粘贴美剧台词、播客转录或文章段落，自动提炼 3～6 条可直接开口用的地道整句。
            </p>
            <TextField
              multiline
              appearance="outlined"
              rows={7}
              aria-label="粘贴外部语料"
              value={corpusText}
              onChange={(e: ChangeEvent<HTMLTextAreaElement>) => setCorpusText(e.target.value)}
              placeholder="在此粘贴英文或目标语种对白、字幕或段落..."
              className="w-full resize-none px-3.5 py-2.5 text-[14px] leading-relaxed"
            />
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="block text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
                  归属大场景
                </span>
                <TextField
                  appearance="outlined"
                  value={parentName}
                  onChange={(e: ChangeEvent<HTMLInputElement>) => setParentName(e.target.value)}
                  className="w-full px-3 py-1.5 text-[13.5px]"
                />
              </label>
              <label className="space-y-1">
                <span className="block text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
                  归属子场景
                </span>
                <TextField
                  appearance="outlined"
                  value={scenarioName}
                  onChange={(e: ChangeEvent<HTMLInputElement>) => setScenarioName(e.target.value)}
                  className="w-full px-3 py-1.5 text-[13.5px]"
                />
              </label>
            </div>

            <div className="space-y-2.5">
              {result.drafts.map((draft, idx) => {
                const isChecked = selected.has(idx)
                return (
                  <div
                    key={idx}
                    onClick={() =>
                      setSelected((prev) => {
                        const next = new Set(prev)
                        if (next.has(idx)) next.delete(idx)
                        else next.add(idx)
                        return next
                      })
                    }
                    className="flex cursor-pointer items-start justify-between gap-3 rounded-[var(--radius-control)] border px-4 py-3 transition-colors"
                    style={{
                      borderColor: isChecked ? 'var(--accent)' : 'var(--border-subtle)',
                      backgroundColor: isChecked ? 'var(--accent-subtle)' : 'var(--card-bg)',
                    }}
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                        {draft.situation}
                      </div>
                      <div className="text-[15px] font-medium" style={{ color: 'var(--text-primary)' }}>
                        {draft.primaryText}
                      </div>
                      {draft.structure.logicTip && (
                        <div className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                          {draft.structure.logicTip}
                        </div>
                      )}
                    </div>
                    <div onClick={(e) => e.stopPropagation()}>
                      <IconButton
                        label="试听"
                        size={32}
                        disabled={playingIdx !== null}
                        onClick={() => handlePreviewPlay(idx, draft.primaryText)}
                        style={{ color: 'var(--accent-fg)' }}
                      >
                        {playingIdx === idx ? (
                          <Loader2 size={14} className="animate-spin" />
                        ) : (
                          <PlayIcon size={14} />
                        )}
                      </IconButton>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </div>

      <div
        className="flex items-center justify-end gap-2 border-t px-6 py-3.5"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        {!result ? (
          <>
            <ActionButton variant="plain" size="md" onClick={onClose}>
              取消
            </ActionButton>
            <ActionButton
              variant="solid"
              tone="accent"
              size="md"
              disabled={extracting || !corpusText.trim()}
              onClick={handleExtract}
              className="gap-1.5"
            >
              {extracting && <Loader2 size={13} className="animate-spin" />}
              <span>{extracting ? '正在提炼...' : '提炼地道表达'}</span>
            </ActionButton>
          </>
        ) : (
          <>
            <ActionButton variant="plain" size="md" onClick={() => setResult(null)}>
              重新粘贴
            </ActionButton>
            <ActionButton
              variant="solid"
              tone="accent"
              size="md"
              disabled={saving || selected.size === 0}
              onClick={handleSave}
              className="gap-1.5"
            >
              {saving && <Loader2 size={13} className="animate-spin" />}
              <span>{saving ? '导入中...' : `收入场景（${selected.size}）`}</span>
            </ActionButton>
          </>
        )}
      </div>
    </ModalShell>
  )
}
