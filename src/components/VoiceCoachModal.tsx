import { useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, Loader2, Mic, Plus, Shuffle, Square, Volume2, X } from 'lucide-react'
import type { CoachMessage, CoachSummaryGap, ExpressionItem } from '../../shared/types'
import { api, blobToPcm16Wav, playSpeechText, stopActiveAudio } from '../services/api'
import { useAppStore } from '../stores/app-store'
import { ActionButton, IconButton, ModalShell, Switch } from 'mrcap-ui'

interface VoiceCoachModalProps {
  scopeLabel: string
  expressions: ExpressionItem[]
  onClose: () => void
  onSendGapToCapture: (seedText: string) => void
}

/**
 * 纯语音情景对练弹窗（复用 L2 ModalShell / Switch / ActionButton，严格不提供打字框）
 */
export function VoiceCoachModal({
  scopeLabel,
  expressions,
  onClose,
  onSendGapToCapture,
}: VoiceCoachModalProps) {
  const pushToast = useAppStore((s) => s.pushToast)

  const [crossScenario, setCrossScenario] = useState(false)
  const [started, setStarted] = useState(false)
  const [messages, setMessages] = useState<CoachMessage[]>([])
  const [recording, setRecording] = useState(false)
  const [busyLabel, setBusyLabel] = useState<string | null>(null)
  const [suggestedEnd, setSuggestedEnd] = useState(false)
  const [showHints, setShowHints] = useState(false)
  const [summary, setSummary] = useState<{
    overallFeedback: string
    gaps: CoachSummaryGap[]
  } | null>(null)

  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const messagesEndRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages.length, busyLabel])

  useEffect(() => {
    return () => {
      stopActiveAudio()
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop()
      }
    }
  }, [])

  function handleClose() {
    stopActiveAudio()
    onClose()
  }

  async function startSession() {
    setStarted(true)
    setMessages([])
    setSummary(null)
    setSuggestedEnd(false)
    setBusyLabel('正在开场...')
    try {
      const res = await api.coachReply({
        scopeLabel,
        expressionIds: expressions.map((e) => e.id),
        history: [],
        crossScenario,
      })
      const firstMsg: CoachMessage = {
        role: 'coach',
        text: res.reply,
        timestamp: new Date().toISOString(),
      }
      setMessages([firstMsg])
      setBusyLabel(null)
      playSpeechText(res.reply, 1.0).catch((err) => {
        console.warn('[VoiceCoach] 开场自动播报跳过：', err)
      })
    } catch (err) {
      setBusyLabel(null)
      setStarted(false)
      pushToast(err instanceof Error ? err.message : '启动对练失败', 'error')
    }
  }

  async function toggleRecording() {
    if (recording) {
      mediaRecorderRef.current?.stop()
      setRecording(false)
      return
    }

    stopActiveAudio()
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const recorder = new MediaRecorder(stream)
      chunksRef.current = []

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data)
      }

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop())
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' })
        if (blob.size < 100) return

        setBusyLabel('正在识别语音...')
        try {
          const wavBlob = await blobToPcm16Wav(blob)
          const { text } = await api.transcribeAudio(wavBlob)
          const userMsg: CoachMessage = {
            role: 'user',
            text,
            timestamp: new Date().toISOString(),
          }
          const nextHistory = [...messages, userMsg]
          setMessages(nextHistory)

          setBusyLabel('对方回应中...')
          const res = await api.coachReply({
            scopeLabel,
            expressionIds: expressions.map((e) => e.id),
            history: messages,
            userUtterance: text,
            crossScenario,
          })
          const coachMsg: CoachMessage = {
            role: 'coach',
            text: res.reply,
            timestamp: new Date().toISOString(),
          }
          setMessages([...nextHistory, coachMsg])
          setSuggestedEnd(res.suggestedEnd)
          setBusyLabel(null)
          playSpeechText(res.reply, 1.0).catch((err) => {
            console.warn('[VoiceCoach] 自动播报跳过：', err)
          })
        } catch (err) {
          setBusyLabel(null)
          pushToast(err instanceof Error ? err.message : '语音识别或回应失败', 'error')
        }
      }

      mediaRecorderRef.current = recorder
      recorder.start()
      setRecording(true)
    } catch {
      pushToast('无法访问麦克风，请检查浏览器权限', 'error')
    }
  }

  async function finishAndSummarize() {
    if (messages.length < 2) {
      handleClose()
      return
    }
    stopActiveAudio()
    setBusyLabel('正在整理卡壳表达...')
    try {
      const res = await api.coachSummarize({
        scopeLabel,
        history: messages,
        expressionIds: expressions.map((e) => e.id),
      })
      setSummary(res)
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '总结失败', 'error')
    } finally {
      setBusyLabel(null)
    }
  }

  return (
    <ModalShell
      open
      onClose={handleClose}
      ariaLabel={`语音对练 ${scopeLabel}`}
      closeOnBackdrop={false}
      panelClassName="foundation-compact-actions flex max-h-[86vh] max-w-lg flex-col overflow-hidden"
    >
      {/* 顶栏 */}
      <div
        className="flex items-center justify-between border-b px-5 py-4"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <h2 className="text-base font-semibold">语音对练 · {scopeLabel}</h2>
        <IconButton label="关闭" size={32} onClick={handleClose} style={{ color: 'var(--text-muted)' }}>
          <X size={16} />
        </IconButton>
      </div>

      {/* 默认折叠的卡壳提示条：实战中卡壳时可点开瞄一眼本场景表达 */}
      {started && !summary && expressions.length > 0 && (
        <div
          className="shrink-0 border-b px-5 py-2.5"
          style={{
            borderColor: 'var(--border-subtle)',
            backgroundColor: 'var(--bg-primary)',
          }}
        >
          <button
            type="button"
            onClick={() => setShowHints((v) => !v)}
            className="flex w-full cursor-pointer items-center justify-between text-[length:var(--type-hint)] transition-opacity hover:opacity-80"
            style={{ color: 'var(--text-muted)' }}
          >
            <span>卡壳了？看一眼本场景句子（{expressions.length}）</span>
            {showHints ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </button>

          {showHints && (
            <div className="scrollbar-hover mt-2.5 max-h-40 space-y-2 overflow-y-auto pr-1">
              {expressions.map((expr) => (
                <div
                  key={expr.id}
                  className="flex items-center justify-between gap-2 text-[length:var(--type-hint)] leading-snug"
                >
                  <div className="min-w-0 flex-1">
                    <div style={{ color: 'var(--text-muted)' }}>{expr.situation}</div>
                    <div className="font-medium" style={{ color: 'var(--text-primary)' }}>
                      {expr.primaryText}
                    </div>
                  </div>
                  <IconButton
                    label="试听"
                    size={28}
                    onClick={() =>
                      playSpeechText(expr.primaryText, 1.0).catch((err) =>
                        pushToast(err instanceof Error ? err.message : '音频播放失败', 'error'),
                      )
                    }
                    style={{ color: 'var(--text-muted)' }}
                  >
                    <Volume2 size={14} />
                  </IconButton>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 主体区 */}
      <div className="scrollbar-stable flex-1 space-y-3 overflow-y-auto px-5 py-4">
        {!started ? (
          <div className="space-y-4 py-3">
            <div
              className="flex items-center justify-between rounded-[var(--radius-control)] p-3.5"
              style={{ backgroundColor: 'var(--bg-secondary)' }}
            >
              <div className="flex items-center gap-2.5 text-sm">
                <Shuffle size={16} style={{ color: 'var(--accent-fg)' }} />
                <span>跨场景抽查（换个新场合考直觉）</span>
              </div>
              <Switch
                checked={crossScenario}
                onChange={setCrossScenario}
                label="跨场景抽查"
              />
            </div>

            <ActionButton
              variant="solid"
              tone="accent"
              size="md"
              onClick={startSession}
              className="w-full py-2.5 text-xs font-medium"
            >
              开始纯语音对练
            </ActionButton>
          </div>
        ) : summary ? (
          <div className="space-y-4">
            <p className="text-sm leading-relaxed" style={{ color: 'var(--text-primary)' }}>
              {summary.overallFeedback}
            </p>

            {summary.gaps.length > 0 && (
              <div className="space-y-2.5">
                <div className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
                  可沉淀的新表达
                </div>
                {summary.gaps.map((gap, i) => (
                  <div
                    key={i}
                    className="space-y-1.5 rounded-[var(--radius-control)] border p-3.5 text-sm"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      backgroundColor: 'var(--bg-primary)',
                    }}
                  >
                    {gap.whatYouSaid && (
                      <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                        你刚才说：{gap.whatYouSaid}
                      </div>
                    )}
                    <div className="font-medium" style={{ color: 'var(--text-primary)' }}>
                      {gap.naturalWay}
                    </div>
                    <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                      {gap.reason}
                    </div>
                    <ActionButton
                      size="sm"
                      variant="plain"
                      padding="none"
                      onClick={() => onSendGapToCapture(`${gap.naturalWay}（${gap.reason}）`)}
                      className="mt-1 gap-1 px-1"
                      style={{ color: 'var(--accent-fg)' }}
                    >
                      <Plus size={13} />
                      <span>收入场景</span>
                    </ActionButton>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {messages.map((m, i) => (
              <div
                key={i}
                className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className="max-w-[85%] rounded-[var(--radius-card)] px-3.5 py-2.5 text-sm leading-relaxed"
                  style={{
                    backgroundColor:
                      m.role === 'user' ? 'var(--accent-subtle)' : 'var(--bg-secondary)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <div>{m.text}</div>
                  {m.role === 'coach' && (
                    <ActionButton
                      size="sm"
                      variant="plain"
                      padding="none"
                      onClick={() =>
                        playSpeechText(m.text, 1.0).catch((err) =>
                          pushToast(err instanceof Error ? err.message : '音频播放失败', 'error'),
                        )
                      }
                      className="mt-1 gap-1 px-1"
                      style={{ color: 'var(--accent-fg)' }}
                    >
                      <Volume2 size={12} />
                      <span>重听</span>
                    </ActionButton>
                  )}
                </div>
              </div>
            ))}

            {busyLabel && (
              <div
                className="inline-flex items-center gap-2 text-xs"
                style={{ color: 'var(--text-muted)' }}
              >
                <Loader2 size={14} className="animate-spin" />
                <span>{busyLabel}</span>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>
        )}
      </div>

      {/* 底部纯语音麦克风控制区（无打字框） */}
      {started && !summary && (
        <div
          className="flex items-center justify-between border-t px-5 py-4"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <ActionButton
            size="md"
            tone={suggestedEnd ? 'accent' : 'neutral'}
            disabled={busyLabel !== null}
            onClick={finishAndSummarize}
          >
            结束并复盘
          </ActionButton>

          <ActionButton
            variant="solid"
            tone={recording ? 'danger' : 'accent'}
            size="md"
            disabled={busyLabel !== null}
            onClick={toggleRecording}
            className="gap-2 rounded-full px-5"
          >
            {recording ? <Square size={14} /> : <Mic size={15} />}
            <span>{recording ? '说完点击发送' : '点击开口说'}</span>
          </ActionButton>
        </div>
      )}
    </ModalShell>
  )
}
