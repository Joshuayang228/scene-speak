import { useState } from 'react'
import type { ExpressionItem } from '../../shared/types'
import { api, playSpeechText } from '../services/api'
import { APP_ICONS } from '../shared/icon-registry'
import { useAppStore } from '../stores/app-store'
import { ActionButton, IconButton, SurfaceCard } from './foundation'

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
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '切换首选失败', 'error')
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

  function handleCardClick() {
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
            className="min-w-0 text-[13px] leading-relaxed"
            style={{ color: 'var(--text-secondary)' }}
          >
            {item.situation}
          </p>

          <div className="flex shrink-0 items-center gap-1" onClick={(e) => e.stopPropagation()}>
            {expanded &&
              (confirmDelete ? (
                <div className="mr-1 flex items-center gap-1">
                  <ActionButton variant="plain" onClick={() => setConfirmDelete(false)}>
                    取消
                  </ActionButton>
                  <ActionButton tone="danger" onClick={handleDelete}>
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
          {sourceScenarioLabel && (
            <div className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
              来源场景 · {sourceScenarioLabel}
            </div>
          )}

          {hasLogicDetail ? (
            <div className="space-y-2 text-[13px] leading-relaxed">
              <div
                className="text-[12px] font-medium"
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
                  className="text-[14px] leading-relaxed"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {forwardChunks.map((fc, idx) => (
                    <span key={`${fc.chunk}-${idx}`}>
                      <span>{fc.chunk}</span>
                      {idx < forwardChunks.length - 1 && (
                        <span
                          aria-hidden="true"
                          className="mx-2 select-none text-[12px]"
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
                className="inline-flex cursor-pointer items-center gap-1.5 text-[12.5px] transition-opacity hover:opacity-80 disabled:opacity-50"
                style={{ color: 'var(--accent-fg)' }}
              >
                {explaining && <LoadingIcon size={13} className="animate-spin" />}
                <span>{explaining ? '正在拆解表达逻辑...' : '补全表达逻辑'}</span>
              </button>
            </div>
          )}

          {item.variants.length > 0 && (
            <div className="space-y-2.5">
              <div className="text-[11.5px] font-medium" style={{ color: 'var(--text-muted)' }}>
                其他说法
              </div>
              <div className="space-y-2.5">
                {item.variants.map((v) => (
                  <div key={v.id} className="flex items-center justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div
                        className="text-[14px] leading-snug"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {v.text}
                      </div>
                      {v.toneHint && (
                        <div className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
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
                        className="cursor-pointer text-[12px] transition-opacity hover:opacity-80"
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
        </div>
      )}
    </SurfaceCard>
  )
}
