import { useState, type ChangeEvent, type KeyboardEvent } from 'react'
import type { ExpressionItem } from '../../shared/types'
import { api, playSpeechText } from '../services/api'
import { APP_ICONS } from '../shared/icon-registry'
import { useAppStore } from '../stores/app-store'
import { ActionButton, IconButton, SurfaceCard, TextField } from 'mrcap-ui'

interface ExpressionCardProps {
  item: ExpressionItem
  /** 仅在跨场景视图（按意图）展示来源场景名，具体场景页传 null */
  sourceScenarioLabel: string | null
  blindMode?: boolean
  isActivePlaying?: boolean
}

/**
 * 极简独立表达卡片
 * - 主面零底部噪音：仅保留短情境 · 首选整句 + 单播放键 · 掌握圆圈勾选。
 * - 点击卡片本身展开/收起唯一详情区：展示「表达逻辑（顺向意群拆块 + 一句话点破，命中 6 维差异时标上中英差异标签）」
 *   以及「其他说法（管听 + 设首选）」。历史旧表达缺失逻辑时提供一键补全入口。
 */
export function ExpressionCard({
  item,
  sourceScenarioLabel,
  blindMode = false,
  isActivePlaying = false,
}: ExpressionCardProps) {
  const applySnapshot = useAppStore((s) => s.applySnapshot)
  const playbackSpeed = useAppStore((s) => s.playbackSpeed)
  const pushToast = useAppStore((s) => s.pushToast)

  const [expanded, setExpanded] = useState(false)
  const [revealedInBlind, setRevealedInBlind] = useState(false)
  const [playingKey, setPlayingKey] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [explaining, setExplaining] = useState(false)
  const [askOpen, setAskOpen] = useState(false)
  const [askInput, setAskInput] = useState('')
  const [asking, setAsking] = useState(false)
  const [askAnswer, setAskAnswer] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [savingEdit, setSavingEdit] = useState(false)
  const [editSituation, setEditSituation] = useState(item.situation)
  const [editPrimaryText, setEditPrimaryText] = useState(item.primaryText)
  const [editVariants, setEditVariants] = useState<Array<{ id?: string; text: string; toneHint: string }>>(
    item.variants.map((v) => ({ id: v.id, text: v.text, toneHint: v.toneHint })),
  )

  const hiddenText = blindMode && !revealedInBlind
  const diffLogicItems = item.structure.logicItems.filter((l) => l.polarity === 'diff')
  const diffTip = item.structure.logicTip?.trim() || item.structure.socialTip?.trim() || ''
  const forwardChunks = (item.structure.forwardChunks ?? []).filter(
    (c) => c.chunk.trim().length > 0,
  )
  const hasLogicDetail = forwardChunks.length > 0 || Boolean(diffTip) || diffLogicItems.length > 0

  const MasteredIcon = APP_ICONS.mastered
  const LearningIcon = APP_ICONS.learning
  const PlayIcon = APP_ICONS.playAudio
  const LoadingIcon = APP_ICONS.loading
  const DeleteIcon = APP_ICONS.delete
  const EditIcon = APP_ICONS.edit

  async function handlePlay(key: string, text: string) {
    setPlayingKey(key)
    try {
      await playSpeechText(text, playbackSpeed)
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '音频播放失败', 'error')
    } finally {
      setPlayingKey((curr) => (curr === key ? null : curr))
    }
  }

  async function handleToggleMastery() {
    const next = item.mastery === 'mastered' ? 'learning' : 'mastered'
    try {
      const snap = await api.updateMastery(item.id, next)
      applySnapshot(snap)
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '状态更新失败', 'error')
    }
  }

  async function handlePromoteVariant(variantId: string) {
    try {
      const snap = await api.promoteVariant(item.id, variantId)
      applySnapshot(snap)
      pushToast('已设为首选表达', 'success')
      // 换句后自动后台重拆新主句的顺向意群与逻辑点破，无需手动点击补全
      void handleExplain()
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '切换首选失败', 'error')
    }
  }

  async function handleAskSubmit() {
    const q = askInput.trim()
    if (!q || asking) return
    setAsking(true)
    try {
      const res = await api.askExpression({
        situation: item.situation,
        primaryText: item.primaryText,
        variants: item.variants.map((v) => v.text),
        question: q,
      })
      setAskAnswer(res.answer)
      setAskInput('')
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '答疑失败，请稍后重试', 'error')
    } finally {
      setAsking(false)
    }
  }

  async function handleDelete() {
    try {
      const snap = await api.deleteExpression(item.id)
      applySnapshot(snap)
      pushToast('已移除该表达', 'info')
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '删除失败', 'error')
    }
  }

  async function handleExplain() {
    if (explaining) return
    setExplaining(true)
    try {
      const snap = await api.explainExpression(item.id)
      applySnapshot(snap)
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '逻辑拆解失败', 'error')
    } finally {
      setExplaining(false)
    }
  }

  function openEditMode() {
    setEditSituation(item.situation)
    setEditPrimaryText(item.primaryText)
    setEditVariants(item.variants.map((v) => ({ id: v.id, text: v.text, toneHint: v.toneHint })))
    setConfirmDelete(false)
    setEditing(true)
  }

  async function handleSaveEdit() {
    const cleanSituation = editSituation.trim()
    const cleanPrimary = editPrimaryText.trim()
    if (!cleanSituation || !cleanPrimary) {
      pushToast('情境与首选表达不能为空', 'info')
      return
    }
    setSavingEdit(true)
    try {
      const snap = await api.updateExpression(item.id, {
        situation: cleanSituation,
        primaryText: cleanPrimary,
        variants: editVariants
          .map((v) => ({
            ...(v.id ? { id: v.id } : {}),
            text: v.text.trim(),
            toneHint: v.toneHint.trim(),
          }))
          .filter((v) => v.text.length > 0),
      })
      applySnapshot(snap)
      setEditing(false)
      pushToast('已保存修改', 'success')
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '保存失败', 'error')
    } finally {
      setSavingEdit(false)
    }
  }

  function handleCardClick() {
    if (editing) return
    if (hiddenText) {
      setRevealedInBlind(true)
      return
    }
    setExpanded((v) => !v)
    setConfirmDelete(false)
  }

  return (
    <SurfaceCard
      as="article"
      padding="none"
      className="group transition-colors"
      style={
        isActivePlaying
          ? {
              borderColor: 'var(--accent)',
              background: 'color-mix(in srgb, var(--accent-subtle) 45%, var(--card-bg))',
            }
          : undefined
      }
    >
      {/* 卡片主面：点击任意空白处展开/收起详情 */}
      <div className="cursor-pointer px-5 py-4" onClick={handleCardClick}>
        <div className="flex items-start justify-between gap-3">
          <p
            className="min-w-0 text-[length:var(--type-control)] leading-relaxed"
            style={{ color: 'var(--text-secondary)' }}
          >
            {item.situation}
          </p>

          <div className="flex shrink-0 items-center gap-1" onClick={(e) => e.stopPropagation()}>
            {expanded && !editing && (
              <IconButton
                label="编辑该表达"
                title="编辑该表达"
                size={28}
                onClick={openEditMode}
                style={{ color: 'var(--text-muted)' }}
              >
                <EditIcon size={14} />
              </IconButton>
            )}
            {expanded &&
              !editing &&
              (confirmDelete ? (
                <div className="foundation-compact-actions mr-1 flex items-center gap-1">
                  <ActionButton size="sm" variant="plain" onClick={() => setConfirmDelete(false)}>
                    取消
                  </ActionButton>
                  <ActionButton size="sm" tone="danger" onClick={handleDelete}>
                    删除
                  </ActionButton>
                </div>
              ) : (
                <IconButton
                  label="删除该表达"
                  title="删除该表达"
                  size={28}
                  onClick={() => setConfirmDelete(true)}
                  style={{ color: 'var(--text-muted)' }}
                >
                  <DeleteIcon size={14} />
                </IconButton>
              ))}
            <IconButton
              label={item.mastery === 'mastered' ? '已掌握（点击改回待巩固）' : '标记为已掌握'}
              title={item.mastery === 'mastered' ? '已掌握' : '待巩固'}
              size={28}
              onClick={handleToggleMastery}
              style={{
                color: item.mastery === 'mastered' ? 'var(--success)' : 'var(--text-muted)',
              }}
            >
              {item.mastery === 'mastered' ? <MasteredIcon size={16} /> : <LearningIcon size={15} />}
            </IconButton>
          </div>
        </div>

        <div className="mt-2.5 flex items-center justify-between gap-4">
          <div className="min-w-0 flex-1">
            {hiddenText ? (
              <span
                className="inline-block rounded-[var(--radius-control)] px-3 py-1.5 text-sm"
                style={{
                  backgroundColor: 'var(--bg-secondary)',
                  color: 'var(--text-muted)',
                }}
              >
                盲听中，点击揭示
              </span>
            ) : (
              <p
                className="text-[17px] font-medium leading-relaxed tracking-[-0.01em]"
                style={{ color: 'var(--text-primary)' }}
              >
                {item.primaryText}
              </p>
            )}
          </div>

          <IconButton
            label={`播放（${playbackSpeed}x）`}
            title={`播放（${playbackSpeed}x）`}
            size={32}
            disabled={playingKey !== null}
            onClick={(e) => {
              e.stopPropagation()
              handlePlay('primary', item.primaryText)
            }}
            style={{
              background: 'var(--accent-subtle)',
              color: 'var(--accent-fg)',
            }}
          >
            {playingKey === 'primary' ? (
              <LoadingIcon size={15} className="animate-spin" />
            ) : (
              <PlayIcon size={15} />
            )}
          </IconButton>
        </div>
      </div>

      {/* 单一整合详情区：同白底、零套盒缩进、零硬横线，全左对齐，先拆主句逻辑再列其他说法 */}
      {expanded && !hiddenText && (
        <div className="space-y-4 px-5 pb-4 pt-1">
          {editing ? (
            <div className="space-y-3" onClick={(e) => e.stopPropagation()}>
              <label className="block space-y-1">
                <span className="text-[length:var(--type-label)] block" style={{ color: 'var(--text-muted)' }}>
                  情境
                </span>
                <TextField
                  appearance="outlined"
                  value={editSituation}
                  onChange={(e: ChangeEvent<HTMLInputElement>) => setEditSituation(e.target.value)}
                  className="foundation-edit-primary w-full px-3 py-1.5"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[length:var(--type-label)] block" style={{ color: 'var(--text-muted)' }}>
                  首选整句
                </span>
                <TextField
                  appearance="outlined"
                  value={editPrimaryText}
                  onChange={(e: ChangeEvent<HTMLInputElement>) => setEditPrimaryText(e.target.value)}
                  className="foundation-edit-primary w-full px-3 py-1.5"
                />
              </label>
              {editVariants.length > 0 && (
                <div className="space-y-2">
                  <span className="text-[length:var(--type-label)] block" style={{ color: 'var(--text-muted)' }}>
                    其他说法（清空即移除）
                  </span>
                  {editVariants.map((v, idx) => (
                    <div key={v.id ?? idx} className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                      <TextField
                        appearance="outlined"
                        placeholder="备选整句"
                        value={v.text}
                        onChange={(e: ChangeEvent<HTMLInputElement>) =>
                          setEditVariants((list) =>
                            list.map((it, i) => (i === idx ? { ...it, text: e.target.value } : it)),
                          )
                        }
                        className="foundation-edit-secondary w-full px-2.5 py-1.5"
                      />
                      <TextField
                        appearance="outlined"
                        placeholder="语气说明（可选）"
                        value={v.toneHint}
                        onChange={(e: ChangeEvent<HTMLInputElement>) =>
                          setEditVariants((list) =>
                            list.map((it, i) =>
                              i === idx ? { ...it, toneHint: e.target.value } : it,
                            ),
                          )
                        }
                        className="foundation-edit-secondary w-full px-2.5 py-1.5"
                      />
                    </div>
                  ))}
                </div>
              )}
              <div className="flex items-center justify-between pt-1">
                {editVariants.length < 3 ? (
                  <button
                    type="button"
                    onClick={() =>
                      setEditVariants((list) => [...list, { text: '', toneHint: '' }])
                    }
                    className="cursor-pointer text-[length:var(--type-caption)] transition-opacity hover:opacity-80"
                    style={{ color: 'var(--accent-fg)' }}
                  >
                    + 加一条备选说法
                  </button>
                ) : (
                  <span />
                )}
                <div className="foundation-compact-actions flex items-center gap-1.5">
                  <ActionButton size="sm" variant="plain" onClick={() => setEditing(false)}>
                    取消
                  </ActionButton>
                  <ActionButton
                    variant="solid"
                    tone="accent"
                    size="sm"
                    disabled={savingEdit}
                    onClick={handleSaveEdit}
                  >
                    {savingEdit ? '保存中...' : '保存'}
                  </ActionButton>
                </div>
              </div>
            </div>
          ) : (
            <>
          {sourceScenarioLabel && (
            <div className="text-[length:var(--type-caption)]" style={{ color: 'var(--text-muted)' }}>
              来源场景 · {sourceScenarioLabel}
            </div>
          )}

          {hasLogicDetail ? (
            <div className="space-y-2 text-[length:var(--type-control)] leading-relaxed">
              <div
                className="text-[length:var(--type-caption)] font-medium"
                style={{
                  color: diffLogicItems.length > 0 ? 'var(--accent-fg)' : 'var(--text-muted)',
                }}
              >
                {diffLogicItems.length > 0
                  ? `中英差异 · ${diffLogicItems.map((l) => l.tag).join(' / ')}`
                  : '表达逻辑'}
              </div>

              {forwardChunks.length > 0 && (
                <div
                  className="text-[length:var(--type-body)] leading-relaxed"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {forwardChunks.map((fc, idx) => (
                    <span key={`${fc.chunk}-${idx}`}>
                      <span>{fc.chunk}</span>
                      {idx < forwardChunks.length - 1 && (
                        <span
                          aria-hidden="true"
                          className="mx-2 select-none text-[length:var(--type-caption)]"
                          style={{ color: 'var(--text-muted)', opacity: 0.55 }}
                        >
                          /
                        </span>
                      )}
                    </span>
                  ))}
                </div>
              )}

              {diffTip && <div style={{ color: 'var(--text-secondary)' }}>{diffTip}</div>}
            </div>
          ) : (
            <div>
              <button
                type="button"
                disabled={explaining}
                onClick={handleExplain}
                className="inline-flex cursor-pointer items-center gap-1.5 text-[length:var(--type-control)] transition-opacity hover:opacity-80 disabled:opacity-50"
                style={{ color: 'var(--accent-fg)' }}
              >
                {explaining && <LoadingIcon size={13} className="animate-spin" />}
                <span>{explaining ? '正在拆解表达逻辑...' : '补全表达逻辑'}</span>
              </button>
            </div>
          )}

          {item.variants.length > 0 && (
            <div className="space-y-2.5">
              <div className="text-[length:var(--type-label)] font-medium" style={{ color: 'var(--text-muted)' }}>
                其他说法
              </div>
              <div className="space-y-2.5">
                {item.variants.map((v) => (
                  <div key={v.id} className="flex items-center justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div
                        className="text-[length:var(--type-body)] leading-snug"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {v.text}
                      </div>
                      {v.toneHint && (
                        <div className="text-[length:var(--type-caption)]" style={{ color: 'var(--text-muted)' }}>
                          {v.toneHint}
                        </div>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <IconButton
                        label="播放"
                        size={28}
                        disabled={playingKey !== null}
                        onClick={() => handlePlay(v.id, v.text)}
                        style={{ color: 'var(--text-muted)' }}
                      >
                        {playingKey === v.id ? (
                          <LoadingIcon size={14} className="animate-spin" />
                        ) : (
                          <PlayIcon size={14} />
                        )}
                      </IconButton>
                      <button
                        type="button"
                        onClick={() => handlePromoteVariant(v.id)}
                        className="cursor-pointer text-[length:var(--type-caption)] transition-opacity hover:opacity-80"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        设首选
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 展开区底部极简「问一句」：查生词或追问用法逻辑，平时收成一行轻文字 */}
          <div className="pt-1" onClick={(e) => e.stopPropagation()}>
            {!askOpen ? (
              <button
                type="button"
                onClick={() => setAskOpen(true)}
                className="cursor-pointer text-[length:var(--type-caption)] transition-opacity hover:opacity-80"
                style={{ color: 'var(--text-muted)' }}
              >
                问一句
              </button>
            ) : (
              <div className="space-y-2.5">
                <div className="flex items-center gap-1.5">
                  <TextField
                    appearance="outlined"
                    value={askInput}
                    onChange={(e: ChangeEvent<HTMLInputElement>) => setAskInput(e.target.value)}
                    onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
                      if (e.key === 'Enter') void handleAskSubmit()
                      if (e.key === 'Escape') setAskOpen(false)
                    }}
                    placeholder="查生词或追问用法，如：为啥用 go"
                    aria-label="追问生词或用法"
                    className="h-8 flex-1 px-2.5 text-[length:var(--type-control)]"
                  />
                  <ActionButton
                    variant="solid"
                    tone="accent"
                    disabled={asking || !askInput.trim()}
                    onClick={() => void handleAskSubmit()}
                    className="h-8 shrink-0 gap-1 px-3 text-[length:var(--type-caption)]"
                  >
                    {asking && <LoadingIcon size={12} className="animate-spin" />}
                    <span>{asking ? '思考中' : '问'}</span>
                  </ActionButton>
                  <ActionButton
                    variant="plain"
                    onClick={() => {
                      setAskOpen(false)
                      setAskAnswer(null)
                    }}
                    className="h-8 shrink-0 px-2 text-[length:var(--type-caption)]"
                  >
                    收起
                  </ActionButton>
                </div>
                {askAnswer && (
                  <p
                    className="text-[length:var(--type-control)] leading-relaxed"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {askAnswer}
                  </p>
                )}
              </div>
            )}
          </div>
            </>
          )}
        </div>
      )}
    </SurfaceCard>
  )
}
