import { z } from 'zod'
import {
  CoachSummaryGapSchema,
  TARGET_LANGUAGE_META,
  type CoachMessage,
  type CoachSummaryGap,
  type ExpressionItem,
} from '../../shared/types.js'
import { chatComplete, chatCompleteJson } from '../llm/client.js'
import { loadPrimaryLLMConfig } from '../llm/config-factory.js'
import { CHINESE_PLAIN_BASELINE, ENGLISH_SPOKEN_BASELINE } from '../prompts/baseline.js'
import { DEFAULT_DATA_DIR, readRawSettings } from '../storage/json-store.js'

/**
 * 陪练 Agent（专职纯语音情景口语对练，无联网、无任何存储写入权限）
 * 设计意图：围绕选中的物理场景或意图开展 3~5 轮自然短对话；
 * 支持开启 crossScenario（故意换一个相似新场景，逼大脑跨分支直接触达旧表达）。
 */

export async function generateCoachReply(
  input: {
    scopeLabel: string
    expressions: ExpressionItem[]
    history: CoachMessage[]
    userUtterance?: string
    crossScenario?: boolean
  },
  dataDir: string = DEFAULT_DATA_DIR,
): Promise<{ reply: string; turnIndex: number; suggestedEnd: boolean }> {
  const [config, settings] = await Promise.all([
    loadPrimaryLLMConfig(dataDir),
    readRawSettings(dataDir),
  ])
  const langMeta = TARGET_LANGUAGE_META[settings.targetLanguage]
  const userTurns =
    input.history.filter((m) => m.role === 'user').length + (input.userUtterance ? 1 : 0)

  const userSituations = input.expressions
    .slice(0, 6)
    .map((e) => e.situation.trim())
    .filter(Boolean)
  const situationHint =
    userSituations.length > 0
      ? `\nThe user is practicing how to handle these moments (DO NOT quote or recite any script; use this ONLY to understand who the user is so you play the opposite side): ${userSituations.join(' / ')}.`
      : ''

  const modePrompt = input.crossScenario
    ? `Setting: Start a FRESH, natural everyday chat in a different casual setting related to "${input.scopeLabel}" so the learner reacts on instinct.`
    : `Setting: A natural, real-life conversation in the scenario "${input.scopeLabel}".`

  const wrapUpHint =
    userTurns >= 4
      ? '\n- This is the final turn: react naturally to what the user just said, then wrap up and say goodbye casually so the chat ends smoothly.'
      : ''

  const systemPrompt = `You are a real native ${langMeta.englishName} speaking partner in a short 3-to-5-turn spoken conversation.
${modePrompt}${situationHint}

CRITICAL ROLE ASSIGNMENT:
- The USER is the protagonist of "${input.scopeLabel}" (e.g., the customer ordering coffee/food, the hotel guest, the passenger, the person asking for help or apologizing).
- YOU MUST play the COUNTERPART on the opposite side (e.g., the barista/server/clerk/receptionist/driver welcoming and serving the user, or the colleague/friend responding to the user). NEVER steal the user's role (e.g., in a coffee shop, YOU are the barista taking their order, NEVER a customer ordering coffee).
- Your very first opening line must immediately establish your counterpart role so the user knows how to respond (for example, as a barista: greeting them and asking what they'd like to order).

${settings.targetLanguage === 'en' ? ENGLISH_SPOKEN_BASELINE : `Speak ONLY natural everyday ${langMeta.englishName} (${langMeta.nativeLabel}), avoiding textbook stiffness.`}

Strict conversation rules:
- FIRST AND FOREMOST, directly respond to the specific content of what the user JUST said. Never ignore their message or force them onto a canned script.
- NEVER repeat a greeting, question, or topic you already asked in earlier turns. Always move the conversation forward naturally.
- Reply ONLY in natural spoken ${langMeta.englishName} (1 to 2 short sentences max).
- No grammar explanations, no Chinese, no bullet points, no emojis.${wrapUpHint}`

  // 始终保留开场 user 触发句，保证严格的 system → user → assistant → user 交替，避免模型上下文失焦
  const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
    { role: 'system', content: systemPrompt },
    {
      role: 'user',
      content: 'Start the conversation naturally with 1 short, vivid opening line.',
    },
  ]

  for (const msg of input.history) {
    messages.push({
      role: msg.role === 'coach' ? 'assistant' : 'user',
      content: msg.text,
    })
  }
  if (input.userUtterance) {
    messages.push({ role: 'user', content: input.userUtterance })
  }

  const reply = await chatComplete({
    config,
    dataDir,
    caller: '陪练回复',
    messages,
    temperature: 0.7,
  })

  return {
    reply,
    turnIndex: userTurns,
    suggestedEnd: userTurns >= 4,
  }
}

const CoachSummaryResultSchema = z.object({
  overallFeedback: z.string().min(1),
  gaps: z.array(CoachSummaryGapSchema).max(4),
})

export async function summarizeCoachSession(
  input: { scopeLabel: string; history: CoachMessage[]; expressions?: ExpressionItem[] },
  dataDir: string = DEFAULT_DATA_DIR,
): Promise<{ overallFeedback: string; gaps: CoachSummaryGap[] }> {
  const [config, settings] = await Promise.all([
    loadPrimaryLLMConfig(dataDir),
    readRawSettings(dataDir),
  ])
  const langMeta = TARGET_LANGUAGE_META[settings.targetLanguage]
  const transcript = input.history
    .map((m) => `${m.role === 'coach' ? 'Partner' : 'Learner'}: ${m.text}`)
    .join('\n')
  const learnedList = (input.expressions ?? [])
    .slice(0, 10)
    .map((e) => `- (${e.situation}) ${e.primaryText}`)
    .join('\n')
  const spokenRule =
    settings.targetLanguage === 'en'
      ? ENGLISH_SPOKEN_BASELINE
      : `【目标语种口语底线（${langMeta.label} · ${langMeta.nativeLabel}）】\n- 仅给出最自然地道的${langMeta.spokenHint}，避免生硬书面翻译。`

  return chatCompleteJson(
    {
      config,
      dataDir,
      caller: '陪练复盘',
      temperature: 0.3,
      messages: [
        {
          role: 'system',
          content: `你是务实的${langMeta.label}口语复盘教练。阅读这段刚结束的纯语音情景对练记录，给出：
1. overallFeedback：1 句具体直白的简体中文点评（指出哪里自然或哪里略显生硬，说完就停）；
2. gaps：最多 3 条用户说得卡壳、偏书面或可以更地道的${langMeta.label}表达（如果表现很自然，可返回空数组或 1 条进阶替换；若学习者卡壳的地方恰好在“已学表达参考”里有现成句子，可优先提醒直接复用）。
每条 gap 包含 {"whatYouSaid":"用户原话","naturalWay":"更地道的${langMeta.label}真人口语整句","reason":"一句大白话说明差别"}。

${spokenRule}

${CHINESE_PLAIN_BASELINE}

严格返回 JSON：{"overallFeedback":"...","gaps":[...]}`,
        },
        {
          role: 'user',
          content: `场景范围：${input.scopeLabel}${learnedList ? `\n已学表达参考：\n${learnedList}` : ''}\n对话记录：\n${transcript}`,
        },
      ],
    },
    CoachSummaryResultSchema,
  )
}
