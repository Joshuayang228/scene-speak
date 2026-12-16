import { CapacitorHttp } from '@capacitor/core'
import { z, type ZodType } from 'zod'
import scenarioMapRaw from '../../data/scenario_map.json'
import { CHINESE_PLAIN_BASELINE, ENGLISH_SPOKEN_BASELINE } from '../../server/prompts/baseline'
import {
  ALL_LOGIC_TAGS,
  AppSettingsSchema,
  CEFR_INTENT_CATEGORIES,
  CaptureSuggestionSchema,
  CoachSummaryGapSchema,
  DIFF_LOGIC_TAGS,
  ExpressionStructureSchema,
  ExtractCorpusResultSchema,
  GeneratedExpressionDraftSchema,
  RefactorPlanSchema,
  SAME_LOGIC_TAG,
  ScenarioMapSchema,
  TARGET_LANGUAGE_META,
  normalizeIntentCategory,
  type AppSettings,
  type CaptureSuggestion,
  type CoachMessage,
  type CoachSummaryGap,
  type ExpressionStructure,
  type ExtractCorpusResult,
  type GeneratedExpressionDraft,
  type IntentProjectionGroup,
  type LogicProjectionGroup,
  type LogicTag,
  type MapMicroScenario,
  type MasteryStatus,
  type RecommendationResult,
  type RefactorPlan,
  type ScenarioMap,
  type TargetLanguage,
  type TreeStoreData,
  type UpdateExpressionInput,
} from '../../shared/types'
import {
  idbReadAudio,
  idbReadSettings,
  idbReadTree,
  idbWriteAudio,
  idbWriteSettings,
  idbWriteTree,
  withIdbTreeLock,
} from './local-store'

/**
 * 安卓单机版纯前端完整业务引擎（零 Node.js 后端依赖）
 *
 * 背景：打包为 Capacitor 安卓 APK 后无本地 Express 服务，但所有 AI / TTS / STT 均走标准 HTTP API。
 * 设计意图：复用 shared/ 唯一契约、data/scenario_map.json 与 server/prompts/baseline.ts，
 * 在手机端借助 IndexedDB 持久化数据与离线 WAV 缓存，并借 CapacitorHttp 原生通道直连模型服务商。
 */

const BUNDLED_MAP: ScenarioMap = ScenarioMapSchema.parse(scenarioMapRaw)
const audioBlobUrlCache = new Map<string, string>()

function makeId(prefix: string): string {
  const raw =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
  return `${prefix}-${raw.slice(0, 8)}`
}

function cleanUrl(url: string, fallback: string): string {
  return (url.trim() || fallback).replace(/\/+$/, '')
}

function maskSecret(key: string): string {
  const trimmed = key.trim()
  if (!trimmed) return ''
  if (trimmed.length <= 8) return '••••••••'
  return `${trimmed.slice(0, 3)}••••${trimmed.slice(-4)}`
}

function isDeepSeekEndpoint(baseUrl: string): boolean {
  return baseUrl.toLowerCase().includes('deepseek.com')
}

/**
 * 将 CapacitorHttp(responseType: 'arraybuffer') 返回的 Base64 字符串无损还原为原始字节。
 * 背景：Android 端 CapacitorHttp 拦截全局 fetch() 时默认按 UTF-8 文本解码响应体，会永久破坏 WAV/MP3 二进制流；
 * 必须显式调用 CapacitorHttp.post(..., responseType: 'arraybuffer') 走原生 Base64 通道。
 */
function base64ToUint8Array(input: string): Uint8Array {
  const cleaned = input.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '')
  const binary = atob(cleaned)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

/**
 * 浏览器端纯 DataView 实现的流式 WAV 头部修正（修复 DeepSeek TTS 0xFFFFFFFF 占位长度）
 */
function patchStreamingWavBytes(bytes: Uint8Array): Uint8Array {
  if (bytes.byteLength < 44) return bytes
  const ascii = (start: number, len: number) =>
    String.fromCharCode(...bytes.slice(start, start + len))
  if (ascii(0, 4) !== 'RIFF' || ascii(8, 4) !== 'WAVE') return bytes

  const patched = new Uint8Array(bytes)
  const view = new DataView(patched.buffer, patched.byteOffset, patched.byteLength)
  view.setUint32(4, patched.byteLength - 8, true)

  let offset = 12
  while (offset + 8 <= patched.byteLength) {
    const chunkId = String.fromCharCode(
      patched[offset],
      patched[offset + 1],
      patched[offset + 2],
      patched[offset + 3],
    )
    if (chunkId === 'data') {
      view.setUint32(offset + 4, patched.byteLength - (offset + 8), true)
      break
    }
    const chunkSize = view.getUint32(offset + 4, true)
    if (chunkSize === 0xffffffff || offset + 8 + chunkSize > patched.byteLength) break
    offset += 8 + chunkSize + (chunkSize % 2)
  }
  return patched
}

/* ==================== 确定性双视角投影 ==================== */

function projectIntents(tree: TreeStoreData): IntentProjectionGroup[] {
  const groups = new Map<string, IntentProjectionGroup>()
  for (const expr of tree.expressions) {
    if (!expr.intent) continue
    const cat = expr.intent.category.trim()
    if (!cat) continue
    const existing = groups.get(cat) ?? {
      category: cat,
      totalCount: 0,
      learningCount: 0,
      masteredCount: 0,
      expressionIds: [],
    }
    existing.totalCount += 1
    if (expr.mastery === 'mastered') existing.masteredCount += 1
    else existing.learningCount += 1
    existing.expressionIds.push(expr.id)
    groups.set(cat, existing)
  }
  return Array.from(groups.values()).sort((a, b) => b.totalCount - a.totalCount)
}

function projectLogics(tree: TreeStoreData): LogicProjectionGroup[] {
  const groups = new Map<LogicTag, LogicProjectionGroup>()
  for (const expr of tree.expressions) {
    for (const item of expr.structure.logicItems) {
      const existing = groups.get(item.tag) ?? {
        tag: item.tag,
        polarity: item.polarity,
        totalCount: 0,
        expressionIds: [],
      }
      if (!existing.expressionIds.includes(expr.id)) {
        existing.totalCount += 1
        existing.expressionIds.push(expr.id)
      }
      groups.set(item.tag, existing)
    }
  }
  return Array.from(groups.values()).sort((a, b) => b.totalCount - a.totalCount)
}

function buildSnapshot(tree: TreeStoreData) {
  return {
    tree,
    intents: projectIntents(tree),
    logicGroups: projectLogics(tree),
  }
}

/* ==================== 统一 LLM 调用与容错归一化 ==================== */

interface ResolvedClientLlm {
  provider: 'openai' | 'gemini' | 'anthropic'
  baseUrl: string
  apiKey: string
  model: string
}

function resolveClientLlm(settings: AppSettings): ResolvedClientLlm {
  const baseUrl = cleanUrl(settings.llm.baseUrl, 'https://api.deepseek.com/v1')
  const lower = baseUrl.toLowerCase()
  const provider: 'openai' | 'gemini' | 'anthropic' =
    settings.llm.provider !== 'auto'
      ? settings.llm.provider
      : lower.includes('anthropic.com')
        ? 'anthropic'
        : lower.includes('generativelanguage.googleapis.com')
          ? 'gemini'
          : 'openai'
  return {
    provider,
    baseUrl,
    apiKey: settings.llm.apiKey.trim(),
    model: settings.llm.model.trim() || 'deepseek-flash',
  }
}

async function clientChatComplete(params: {
  config: ResolvedClientLlm
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>
  temperature?: number
  jsonMode?: boolean
}): Promise<string> {
  const { config, messages, temperature = 0.4, jsonMode = false } = params
  if (!config.apiKey && !config.baseUrl.includes('localhost') && !config.baseUrl.includes('127.0.0.1')) {
    throw new Error('请先在设置中配置模型 API Key')
  }

  if (config.provider === 'gemini') {
    const sys = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n')
    const contents = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      }))
    const body: Record<string, unknown> = {
      contents,
      generationConfig: {
        temperature,
        ...(jsonMode ? { responseMimeType: 'application/json' } : {}),
      },
    }
    if (sys) body.systemInstruction = { parts: [{ text: sys }] }
    const res = await fetch(
      `${config.baseUrl}/models/${encodeURIComponent(config.model)}:generateContent?key=${encodeURIComponent(config.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
    )
    if (!res.ok) throw new Error(`模型服务返回异常（HTTP ${res.status}）`)
    const payload = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>
    }
    const text = payload.candidates?.[0]?.content?.parts?.[0]?.text?.trim()
    if (!text) throw new Error('模型返回内容为空')
    return text
  }

  if (config.provider === 'anthropic') {
    const sys = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n')
    const res = await fetch(`${config.baseUrl}/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': config.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: config.model,
        max_tokens: 2048,
        temperature,
        ...(sys ? { system: sys } : {}),
        messages: messages.filter((m) => m.role !== 'system'),
      }),
    })
    if (!res.ok) throw new Error(`模型服务返回异常（HTTP ${res.status}）`)
    const payload = (await res.json()) as { content?: Array<{ type: string; text?: string }> }
    const text = payload.content?.find((c) => c.type === 'text')?.text?.trim()
    if (!text) throw new Error('模型返回内容为空')
    return text
  }

  const body: Record<string, unknown> = {
    model: config.model,
    messages,
    temperature,
  }
  if (jsonMode) body.response_format = { type: 'json_object' }
  if (/deepseek\.com|bigmodel\.cn|dashscope\.aliyuncs\.com/i.test(config.baseUrl)) {
    body.thinking = { type: 'disabled' }
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`

  const res = await fetch(`${config.baseUrl}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`模型服务返回异常（HTTP ${res.status}）`)
  const payload = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>
  }
  const text = payload.choices?.[0]?.message?.content?.trim()
  if (!text) throw new Error('模型返回内容为空')
  return text
}

function extractJsonString(raw: string): string {
  const trimmed = raw.trim()
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fenced?.[1]) return fenced[1].trim()
  const first = trimmed.indexOf('{')
  const last = trimmed.lastIndexOf('}')
  if (first !== -1 && last > first) return trimmed.slice(first, last + 1)
  return trimmed
}

async function clientChatJson<T>(
  params: {
    config: ResolvedClientLlm
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>
    temperature?: number
  },
  schema: ZodType<T>,
  normalize?: (raw: unknown) => unknown,
): Promise<T> {
  const raw = await clientChatComplete({ ...params, jsonMode: true })
  let parsed: unknown
  try {
    parsed = JSON.parse(extractJsonString(raw))
  } catch {
    throw new Error('模型返回的 JSON 格式无法解析，请重试')
  }
  const normalized = normalize ? normalize(parsed) : parsed
  const result = schema.safeParse(normalized)
  if (!result.success) {
    throw new Error('模型返回结构不完整，请重试一次')
  }
  return result.data
}

function normalizeLogicTag(rawTag: unknown, rawPolarity?: unknown): LogicTag {
  if (typeof rawTag === 'string') {
    const cleaned = rawTag.replace(/[\s，,。、·•\-_]/g, '')
    for (const tag of ALL_LOGIC_TAGS) {
      if (tag.replace(/[\s，,]/g, '') === cleaned) return tag
    }
    if (cleaned.includes('特写') || cleaned.includes('拉远') || cleaned.includes('重点在前')) {
      return '先特写，再拉远'
    }
    if (cleaned.includes('方向') || cleaned.includes('小动词')) return '动作带方向'
    if (cleaned.includes('物') && (cleaned.includes('主角') || cleaned.includes('主语'))) {
      return '让物当主角'
    }
    if (cleaned.includes('退一步') || cleaned.includes('客气') || cleaned.includes('委婉')) {
      return '退一步表客气'
    }
    if (cleaned.includes('状态')) return '说状态，不说动作'
    if (cleaned.includes('被动') || cleaned.includes('受事') || cleaned.includes('结果')) {
      return '被动看结果'
    }
    if (cleaned.includes('一致')) return SAME_LOGIC_TAG
  }
  return rawPolarity === 'diff' ? DIFF_LOGIC_TAGS[0] : SAME_LOGIC_TAG
}

function normalizeDraft(draft: unknown): unknown {
  if (!draft || typeof draft !== 'object') return draft
  const d = draft as Record<string, unknown>
  const rawStructure =
    d.structure && typeof d.structure === 'object' ? (d.structure as Record<string, unknown>) : {}
  const rawItems = Array.isArray(rawStructure.logicItems) ? rawStructure.logicItems : []

  const seen = new Set<string>()
  const logicItems: { polarity: 'diff'; tag: LogicTag; abstractLogic: string }[] = []
  for (const item of rawItems) {
    if (!item || typeof item !== 'object') continue
    const it = item as Record<string, unknown>
    const tag = normalizeLogicTag(it.tag, it.polarity)
    if (tag === SAME_LOGIC_TAG || seen.has(tag)) continue
    seen.add(tag)
    logicItems.push({ polarity: 'diff', tag, abstractLogic: tag })
    if (logicItems.length >= 2) break
  }

  const logicTip =
    typeof rawStructure.logicTip === 'string' && rawStructure.logicTip.trim()
      ? rawStructure.logicTip.trim()
      : undefined

  const forwardChunks = Array.isArray(rawStructure.forwardChunks)
    ? rawStructure.forwardChunks
        .slice(0, 5)
        .map((c) => {
          if (typeof c === 'string' && c.trim()) {
            return { chunk: c.trim(), role: '意群' }
          }
          if (c && typeof c === 'object') {
            const co = c as Record<string, unknown>
            const chunk = typeof co.chunk === 'string' ? co.chunk.trim() : ''
            const role = typeof co.role === 'string' && co.role.trim() ? co.role.trim() : '意群'
            if (chunk) return { chunk, role }
          }
          return null
        })
        .filter((c): c is { chunk: string; role: string } => c !== null)
    : []

  let normalizedIntent: { category: string; trigger: string } | null = null
  if (d.intent && typeof d.intent === 'object') {
    const rawIntent = d.intent as Record<string, unknown>
    const category = normalizeIntentCategory(rawIntent.category)
    if (category) {
      const trigger =
        typeof rawIntent.trigger === 'string' && rawIntent.trigger.trim()
          ? rawIntent.trigger.trim()
          : category
      normalizedIntent = { category, trigger }
    }
  }

  const rawVariants = Array.isArray(d.variants) ? d.variants : []
  const variants = rawVariants
    .slice(0, 3)
    .map((v) => {
      if (typeof v === 'string' && v.trim()) return { text: v.trim(), toneHint: '' }
      if (v && typeof v === 'object') {
        const vo = v as Record<string, unknown>
        const text = typeof vo.text === 'string' ? vo.text.trim() : ''
        const toneHint = typeof vo.toneHint === 'string' ? vo.toneHint.trim() : ''
        if (text) return { text, toneHint }
      }
      return null
    })
    .filter((v): v is { text: string; toneHint: string } => v !== null)

  return {
    ...d,
    variants,
    intent: normalizedIntent,
    structure: {
      englishNote: typeof rawStructure.englishNote === 'string' ? rawStructure.englishNote : '',
      logicItems,
      ...(logicTip ? { logicTip } : {}),
      forwardChunks,
    },
  }
}

function buildGardenerRules(lang: TargetLanguage): string {
  const meta = TARGET_LANGUAGE_META[lang]
  const isEnglish = lang === 'en'
  const spokenBaseline = isEnglish
    ? ENGLISH_SPOKEN_BASELINE
    : `【目标语种口语底线（${meta.label} · ${meta.nativeLabel}）】\n- 只生成最自然地道的${meta.spokenHint}，严禁翻译腔和书面长句。`
  const logicItemsRule = isEnglish
    ? `     - logicItems（可选）：仅当明显命中以下 6 个固定标签之一时：[${DIFF_LOGIC_TAGS.join('、')}]，才填 1~2 项 {"polarity":"diff","tag":"标签名","abstractLogic":"标签名"}；未命中返回 []。`
    : `     - logicItems：非英语语种直接返回空数组 []。`
  return `
你是一位专为“想戒掉脑内中译外、练地道日常${meta.label}口语与听力”的学习者服务的表达设计师。

${spokenBaseline}

${CHINESE_PLAIN_BASELINE}

严格遵守以下输出规则：
1. 每条表达包含：
   - situation：严格不超过 10 个字的极简中文短语说明真正触发开口的交际诉求，禁止啰嗦长句，禁止硬编与句意无关的物理地点或道具，严禁翻译目标语整句。
   - primaryText：1 句最地道、最顺口的${meta.label}（${meta.nativeLabel}）日常口语整句（首选，管说）。
   - variants：1~2 句同一件事但不同语气/正式度的${meta.label}常见说法（备选，管听），toneHint 用简短中文说明语气差异。
   - intent：严格采用 CEFR《Threshold 1990》6 大交际功能枚举：[${CEFR_INTENT_CATEGORIES.join('、')}]。
     仅当该表达背后有明确交际功能时填 {"category":"严格取上述6个词之一","trigger":"1句极短说明"}，纯事务句设 null。
   - structure（每条表达必须提供顺向拆块与一句话逻辑，帮学习者戒掉倒序翻译）：
     - forwardChunks（必填）：把 primaryText 按母语说话的顺向思维顺序拆成 2~4 个意群对象，每项 {"chunk":"原词切分","role":"2~4字镜头角色"}（严禁整句翻译）。
     - logicTip（必填）：1 句不超过 30 字的简体中文大白话，点破“母语者为什么这样组织这句话 / 哪个词块是灵魂”（不逐字翻译，不讲语法黑话）。
${logicItemsRule}
     - englishNote 留空字符串即可。
`
}

const ScenarioDraftBatchSchema = z.object({
  expressions: z.array(GeneratedExpressionDraftSchema).min(1).max(6),
})

const LLMRecommendationPickSchema = z.object({
  scenarioId: z.string().min(1),
  reason: z.string().min(1),
})

const CoachSummaryResultSchema = z.object({
  overallFeedback: z.string().min(1),
  gaps: z.array(CoachSummaryGapSchema).max(4),
})

/* ==================== 导出完整原生 API 实现 ==================== */

export const nativeApi = {
  getTree: async () => {
    const tree = await idbReadTree()
    return buildSnapshot(tree)
  },

  getScenarioMap: async () => BUNDLED_MAP,

  getRecommendation: async (excludeIds: string[] = []): Promise<{ recommendation: RecommendationResult | null }> => {
    const tree = await idbReadTree()
    const litMapIds = new Set(
      tree.nodes.map((n) => n.mapScenarioId).filter((id): id is string => Boolean(id)),
    )
    const litNames = new Set(tree.nodes.map((n) => n.name.trim()))
    const excluded = new Set(excludeIds)

    const unlit: MapMicroScenario[] = []
    for (const cat of BUNDLED_MAP.categories) {
      for (const sc of cat.scenarios) {
        if (litMapIds.has(sc.id) || litNames.has(sc.name.trim()) || excluded.has(sc.id)) continue
        unlit.push({
          id: sc.id,
          categoryId: cat.id,
          categoryName: cat.name,
          name: sc.name,
          description: sc.description,
          priority: sc.priority,
        })
      }
    }
    if (unlit.length === 0) return { recommendation: null }

    const sorted = [...unlit].sort((a, b) => a.priority - b.priority)
    const fallbackPick = sorted[0]
    const settings = await idbReadSettings()
    const config = resolveClientLlm(settings)

    if (!config.apiKey) {
      return {
        recommendation: {
          scenario: fallbackPick,
          reason:
            tree.nodes.length === 0
              ? '最常碰到的日常开头，学完马上用得上'
              : '平时高频会遇到的场合，顺手收进目录',
          source: 'heuristic',
        },
      }
    }

    try {
      const learnedNames = tree.nodes.filter((n) => n.parentId !== null).map((n) => n.name)
      const pick = await clientChatJson(
        {
          config,
          temperature: 0.3,
          messages: [
            {
              role: 'system',
              content: `你是英语口语学习推荐助手。根据用户已学场景和待探索场景池，挑出最适合现在点亮的 1 个新场景，并用一句严格不超过 15 字的简体中文大白话说清楚“学完能在什么时候用”。
${CHINESE_PLAIN_BASELINE}
只返回 JSON：{"scenarioId":"...","reason":"..."}。`,
            },
            {
              role: 'user',
              content: JSON.stringify({
                learnedScenarios: learnedNames,
                candidates: sorted.slice(0, 18).map((c) => ({
                  id: c.id,
                  category: c.categoryName,
                  name: c.name,
                  desc: c.description,
                  priority: c.priority,
                })),
              }),
            },
          ],
        },
        LLMRecommendationPickSchema,
      )
      const matched = sorted.find((c) => c.id === pick.scenarioId) ?? fallbackPick
      return {
        recommendation: { scenario: matched, reason: pick.reason.trim(), source: 'llm' },
      }
    } catch {
      return {
        recommendation: {
          scenario: fallbackPick,
          reason: '平时经常会碰到，学完就能直接开口',
          source: 'heuristic',
        },
      }
    }
  },

  addExpressionsBatch: async (payload: {
    parentName: string
    scenarioName: string
    description?: string
    mapScenarioId?: string | null
    existingScenarioNodeId?: string | null
    drafts: GeneratedExpressionDraft[]
  }) => {
    const data = await idbReadTree()
    const now = new Date().toISOString()
    let targetNodeId = payload.existingScenarioNodeId ?? null

    if (!targetNodeId || !data.nodes.some((n) => n.id === targetNodeId)) {
      let parent = data.nodes.find(
        (n) => n.parentId === null && n.name.trim() === payload.parentName.trim(),
      )
      if (!parent) {
        parent = {
          id: makeId('node'),
          name: payload.parentName.trim(),
          parentId: null,
          description: '',
          mapScenarioId: null,
          order: data.nodes.filter((n) => n.parentId === null).length,
          createdAt: now,
        }
        data.nodes.push(parent)
      }
      let child = data.nodes.find(
        (n) =>
          n.parentId === parent!.id &&
          (n.name.trim() === payload.scenarioName.trim() ||
            (payload.mapScenarioId && n.mapScenarioId === payload.mapScenarioId)),
      )
      if (!child) {
        child = {
          id: makeId('node'),
          name: payload.scenarioName.trim(),
          parentId: parent.id,
          description: payload.description?.trim() ?? '',
          mapScenarioId: payload.mapScenarioId ?? null,
          order: data.nodes.filter((n) => n.parentId === parent!.id).length,
          createdAt: now,
        }
        data.nodes.push(child)
      }
      targetNodeId = child.id
    }

    for (const draft of payload.drafts) {
      data.expressions.push({
        id: makeId('expr'),
        scenarioNodeId: targetNodeId,
        situation: draft.situation.trim(),
        primaryText: draft.primaryText.trim(),
        variants: draft.variants.map((v) => ({
          id: makeId('var'),
          text: v.text.trim(),
          toneHint: v.toneHint.trim(),
        })),
        intent: draft.intent,
        structure: draft.structure,
        mastery: 'learning',
        createdAt: now,
        updatedAt: now,
      })
    }

    const saved = await idbWriteTree(data)
    return buildSnapshot(saved)
  },

  updateMastery: async (expressionId: string, mastery: MasteryStatus) =>
    withIdbTreeLock(async (lang) => {
      const data = await idbReadTree(lang)
      const item = data.expressions.find((e) => e.id === expressionId)
      if (!item) throw new Error('表达不存在')
      item.mastery = mastery
      item.updatedAt = new Date().toISOString()
      return buildSnapshot(await idbWriteTree(data, lang))
    }),

  explainExpression: async (expressionId: string) => {
    const data = await idbReadTree()
    const target = data.expressions.find((e) => e.id === expressionId)
    if (!target) throw new Error('未找到对应的表达记录')
    const settings = await idbReadSettings()
    const config = resolveClientLlm(settings)
    const raw = await clientChatJson(
      {
        config,
        temperature: 0.3,
        messages: [
          {
            role: 'system',
            content: `你是英语口语表达逻辑拆解助手。
${CHINESE_PLAIN_BASELINE}
请对给定英文整句输出顺向拆块与一句话逻辑点破：
- forwardChunks（必填）：把英文整句按母语说话的顺向思维顺序拆成 2~4 个意群对象，每项 {"chunk":"英文原词切分","role":"2~4字镜头角色"}（不逐字翻译）。
- logicTip（必填）：1 句不超过 30 字的简体中文大白话，点破“老外为什么这样组织这句话 / 哪个词块是灵魂”（不逐字翻译，不讲语法黑话）。
- logicItems（可选）：仅当明显命中以下 6 个固定标签之一时：[${DIFF_LOGIC_TAGS.join('、')}]，才填 1~2 项 {"polarity":"diff","tag":"标签名","abstractLogic":"标签名"}；未命中返回 []。
严格返回 JSON：{"forwardChunks":[{"chunk":"...","role":"..."}],"logicTip":"...","logicItems":[],"englishNote":""}`,
          },
          {
            role: 'user',
            content: JSON.stringify({
              situation: target.situation,
              primaryText: target.primaryText,
            }),
          },
        ],
      },
      z.unknown(),
    )
    const normalized = normalizeDraft({ structure: raw }) as { structure: ExpressionStructure }
    target.structure = ExpressionStructureSchema.parse(normalized.structure)
    target.updatedAt = new Date().toISOString()
    return buildSnapshot(await idbWriteTree(data))
  },

  promoteVariant: async (expressionId: string, variantId: string) =>
    withIdbTreeLock(async (lang) => {
      const data = await idbReadTree(lang)
      const item = data.expressions.find((e) => e.id === expressionId)
      if (!item) throw new Error('表达不存在')
      const idx = item.variants.findIndex((v) => v.id === variantId)
      if (idx === -1) throw new Error('备选说法不存在')
      const [picked] = item.variants.splice(idx, 1)
      const oldPrimary = item.primaryText
      item.primaryText = picked.text
      item.variants.unshift({ id: makeId('var'), text: oldPrimary, toneHint: '' })
      // 换句后原顺向拆块与逻辑点破已不匹配新主句，自动重置为空以便按需重拆
      item.structure = { englishNote: '', logicItems: [], forwardChunks: [] }
      item.updatedAt = new Date().toISOString()
      return buildSnapshot(await idbWriteTree(data, lang))
    }),

  updateExpression: async (expressionId: string, input: UpdateExpressionInput) =>
    withIdbTreeLock(async (lang) => {
      const data = await idbReadTree(lang)
      const item = data.expressions.find((e) => e.id === expressionId)
      if (!item) throw new Error('表达不存在')
      const nextPrimary = input.primaryText.trim()
      if (nextPrimary !== item.primaryText) {
        item.structure = { englishNote: '', logicItems: [], forwardChunks: [] }
      }
      item.situation = input.situation.trim()
      item.primaryText = nextPrimary
      if (input.variants !== undefined) {
        item.variants = input.variants
          .map((v) => ({
            id: v.id || makeId('var'),
            text: v.text.trim(),
            toneHint: v.toneHint.trim(),
          }))
          .filter((v) => v.text.length > 0)
      }
      item.updatedAt = new Date().toISOString()
      return buildSnapshot(await idbWriteTree(data, lang))
    }),

  deleteExpression: async (expressionId: string) =>
    withIdbTreeLock(async (lang) => {
      const data = await idbReadTree(lang)
      data.expressions = data.expressions.filter((e) => e.id !== expressionId)
      return buildSnapshot(await idbWriteTree(data, lang))
    }),

  renameNode: async (nodeId: string, name: string) =>
    withIdbTreeLock(async (lang) => {
      const data = await idbReadTree(lang)
      const node = data.nodes.find((n) => n.id === nodeId)
      if (!node) throw new Error('场景不存在')
      node.name = name.trim()
      return buildSnapshot(await idbWriteTree(data, lang))
    }),

  deleteNode: async (nodeId: string) =>
    withIdbTreeLock(async (lang) => {
      const data = await idbReadTree(lang)
      if (!data.nodes.some((n) => n.id === nodeId)) throw new Error('场景不存在')
      const toDelete = new Set<string>([nodeId])
      const queue = [nodeId]
      while (queue.length > 0) {
        const current = queue.shift()!
        for (const n of data.nodes) {
          if (n.parentId === current && !toDelete.has(n.id)) {
            toDelete.add(n.id)
            queue.push(n.id)
          }
        }
      }
      data.nodes = data.nodes.filter((n) => !toDelete.has(n.id))
      data.expressions = data.expressions.filter((e) => !toDelete.has(e.scenarioNodeId))
      return buildSnapshot(await idbWriteTree(data, lang))
    }),

  extractCorpus: async (corpusText: string): Promise<{ result: ExtractCorpusResult }> => {
    const [settings, tree] = await Promise.all([idbReadSettings(), idbReadTree()])
    const config = resolveClientLlm(settings)
    const raw = await clientChatJson(
      {
        config,
        temperature: 0.4,
        messages: [
          {
            role: 'system',
            content: `${buildGardenerRules(settings.targetLanguage)}
任务：阅读用户粘贴的外部语料（剧集台词/播客/文章段落），提炼 3~6 条最值得背下来直接开口用的地道口语整句，并给出建议归类的大场景与子场景。
严格返回 JSON：
{"suggestedParentName":"...","suggestedScenarioName":"...","existingScenarioNodeId":null,"drafts":[{"situation":"...","primaryText":"...","variants":[{"text":"...","toneHint":"..."}],"intent":null,"structure":{"englishNote":"","logicItems":[],"logicTip":"...","forwardChunks":[{"chunk":"...","role":"..."}]}}]}`,
          },
          {
            role: 'user',
            content: JSON.stringify({
              corpusText: corpusText.slice(0, 4000),
              existingNodes: tree.nodes.map((n) => ({
                id: n.id,
                name: n.name,
                parentId: n.parentId,
              })),
            }),
          },
        ],
      },
      z.unknown(),
    )
    const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
    const existingId =
      typeof obj.existingScenarioNodeId === 'string' && obj.existingScenarioNodeId.trim()
        ? obj.existingScenarioNodeId.trim()
        : null
    const matchedNode = existingId ? tree.nodes.find((n) => n.id === existingId) : undefined
    const matchedParent = matchedNode?.parentId
      ? tree.nodes.find((n) => n.id === matchedNode.parentId)
      : undefined
    const rawDrafts = Array.isArray(obj.drafts)
      ? obj.drafts
      : Array.isArray(obj.expressions)
        ? obj.expressions
        : []
    const result = ExtractCorpusResultSchema.parse({
      existingScenarioNodeId: matchedNode ? matchedNode.id : null,
      suggestedParentName:
        (typeof obj.suggestedParentName === 'string' && obj.suggestedParentName.trim()) ||
        matchedParent?.name ||
        matchedNode?.name ||
        '日常与兴趣',
      suggestedScenarioName:
        (typeof obj.suggestedScenarioName === 'string' && obj.suggestedScenarioName.trim()) ||
        matchedNode?.name ||
        '语料精选',
      drafts: rawDrafts.slice(0, 6).map(normalizeDraft),
    })
    return { result }
  },

  askExpression: async (payload: {
    situation: string
    primaryText: string
    variants?: string[]
    question: string
  }): Promise<{ answer: string }> => {
    const settings = await idbReadSettings()
    const config = resolveClientLlm(settings)
    const langMeta = TARGET_LANGUAGE_META[settings.targetLanguage]
    const answer = await clientChatComplete({
      config,
      temperature: 0.4,
      messages: [
        {
          role: 'system',
          content: `你是${langMeta.label}口语答疑助手。用户正在学习一张场景表达卡片，对其中某个生词或用法逻辑有疑问。
${CHINESE_PLAIN_BASELINE}
回答规则：
- 只用 2~3 句简体中文大白话直接回答问题（总字数不超过 110 字），说完就停。
- 查词时：先给在这句话里的核心意思与画面感，再补一句最常用的引申或搭配。
- 问“为什么这么说/为什么用某个词”时：直接点破母语者的底层逻辑或语感差别，不背语法术语、不使用列表符号。`,
        },
        {
          role: 'user',
          content: `卡片情境：${payload.situation}\n首选整句：${payload.primaryText}${
            payload.variants && payload.variants.length > 0
              ? `\n其他说法：${payload.variants.join(' / ')}`
              : ''
          }\n用户问题：${payload.question}`,
        },
      ],
    })
    return { answer }
  },

  applyRefactor: async (plan: RefactorPlan) => {
    const data = await idbReadTree()
    const tempIdMap = new Map<string, string>()
    const now = new Date().toISOString()
    for (const op of plan.operations) {
      if (op.type === 'create_node') {
        const realId = makeId('node')
        tempIdMap.set(op.tempId, realId)
        const resolvedParentId = op.parentId ? (tempIdMap.get(op.parentId) ?? op.parentId) : null
        data.nodes.push({
          id: realId,
          name: op.name.trim(),
          parentId: resolvedParentId,
          description: op.description.trim(),
          mapScenarioId: null,
          order: data.nodes.filter((n) => n.parentId === resolvedParentId).length,
          createdAt: now,
        })
      } else if (op.type === 'rename_node') {
        const node = data.nodes.find((n) => n.id === op.nodeId)
        if (node) node.name = op.newName.trim()
      } else if (op.type === 'move_expression') {
        const expr = data.expressions.find((e) => e.id === op.expressionId)
        const resolvedTarget = tempIdMap.get(op.targetScenarioNodeId) ?? op.targetScenarioNodeId
        if (expr && data.nodes.some((n) => n.id === resolvedTarget)) {
          expr.scenarioNodeId = resolvedTarget
          expr.updatedAt = now
        }
      }
    }
    return buildSnapshot(await idbWriteTree(data))
  },

  generateScenarioDrafts: async (payload: {
    categoryName: string
    scenarioName: string
    description?: string
  }): Promise<{ drafts: GeneratedExpressionDraft[] }> => {
    const settings = await idbReadSettings()
    const config = resolveClientLlm(settings)
    const result = await clientChatJson(
      {
        config,
        temperature: 0.5,
        messages: [
          { role: 'system', content: buildGardenerRules(settings.targetLanguage) },
          {
            role: 'user',
            content: `请为完整真实生活场景「${payload.categoryName} → ${payload.scenarioName}」（场景流：${payload.description || payload.scenarioName}）生成 4 条按真实对话推进顺序串联的地道口语表达（开场起手 → 承接回应 → 展开互动 → 自然收尾）。
禁止生成意思雷同的同义替换，每一条必须推进对话进入下一步！
严格返回 JSON：{"expressions":[...]}`,
          },
        ],
      },
      ScenarioDraftBatchSchema,
      (raw) => {
        if (!raw || typeof raw !== 'object') return raw
        const obj = raw as Record<string, unknown>
        if (!Array.isArray(obj.expressions)) return raw
        return { ...obj, expressions: obj.expressions.map(normalizeDraft) }
      },
    )
    return { drafts: result.expressions }
  },

  captureThought: async (userInput: string): Promise<{ suggestion: CaptureSuggestion }> => {
    const [settings, tree] = await Promise.all([idbReadSettings(), idbReadTree()])
    const config = resolveClientLlm(settings)
    const existingTreeSummary = tree.nodes.map((n) => ({
      id: n.id,
      name: n.name,
      parentId: n.parentId,
    }))
    const suggestion = await clientChatJson(
      {
        config,
        temperature: 0.4,
        messages: [
          { role: 'system', content: buildGardenerRules(settings.targetLanguage) },
          {
            role: 'user',
            content: `用户随手捕捉了一段中文想法或喜欢的英文台词：
「${userInput}」

用户当前已有的物理场景目录：
${JSON.stringify(existingTreeSummary)}

请：
1. 判断它最适合挂在哪个物理场景下（优先复用已有子场景并填 existingScenarioNodeId；若没有合适子场景则设 existingScenarioNodeId 为 null，给出 suggestedParentName 与 suggestedScenarioName）。
2. 生成对应的 1 条完整表达 draft。
严格返回 JSON：
{"suggestedParentName":"...","suggestedScenarioName":"...","existingScenarioNodeId":null或"node-xxx","draft":{...}}`,
          },
        ],
      },
      CaptureSuggestionSchema,
      (raw) => {
        if (!raw || typeof raw !== 'object') return raw
        const obj = raw as Record<string, unknown>
        const existingId =
          typeof obj.existingScenarioNodeId === 'string' && obj.existingScenarioNodeId.trim()
            ? obj.existingScenarioNodeId.trim()
            : null
        const matchedNode = existingId ? tree.nodes.find((n) => n.id === existingId) : undefined
        const matchedParent = matchedNode?.parentId
          ? tree.nodes.find((n) => n.id === matchedNode.parentId)
          : undefined
        return {
          ...obj,
          existingScenarioNodeId: matchedNode ? matchedNode.id : null,
          suggestedParentName:
            (typeof obj.suggestedParentName === 'string' && obj.suggestedParentName.trim()) ||
            matchedParent?.name ||
            matchedNode?.name ||
            '日常社交',
          suggestedScenarioName:
            (typeof obj.suggestedScenarioName === 'string' && obj.suggestedScenarioName.trim()) ||
            matchedNode?.name ||
            '随手记',
          draft: normalizeDraft(obj.draft),
        }
      },
    )
    return { suggestion }
  },

  previewRefactor: async (nodeId: string, instruction?: string): Promise<{ plan: RefactorPlan }> => {
    const [settings, tree] = await Promise.all([idbReadSettings(), idbReadTree()])
    const config = resolveClientLlm(settings)
    const targetNode = tree.nodes.find((n) => n.id === nodeId)
    if (!targetNode) throw new Error('待整理场景不存在')
    const childIds = new Set([
      targetNode.id,
      ...tree.nodes.filter((n) => n.parentId === targetNode.id).map((n) => n.id),
    ])
    const plan = await clientChatJson(
      {
        config,
        temperature: 0.3,
        messages: [
          {
            role: 'system',
            content: `你是英语场景目录整理助手。你只提出清晰的场景拆分、合并或重命名建议（保持 2~3 层扁平结构），绝不删除任何表达。
重要原则：
- 严禁按“电梯/茶水间/门口”等无关琐碎地点把紧凑场景硬拆成 1~2 句的碎片子节点。
- 若当前分支本身已经清晰紧凑、无需拆分，直接返回 "operations": [] 并在 summary 说明无需拆分。
严格返回 JSON：
{"summary":"...","operations":[{"type":"create_node","tempId":"tmp-1","name":"...","parentId":"...","description":"..."},{"type":"rename_node","nodeId":"...","newName":"..."},{"type":"move_expression","expressionId":"...","targetScenarioNodeId":"..."}]}`,
          },
          {
            role: 'user',
            content: JSON.stringify({
              targetNode,
              userInstruction: instruction?.trim() || '帮我把这根分支理顺',
              relatedNodes: tree.nodes.filter((n) => childIds.has(n.id)),
              relatedExprs: tree.expressions
                .filter((e) => childIds.has(e.scenarioNodeId))
                .map((e) => ({
                  id: e.id,
                  scenarioNodeId: e.scenarioNodeId,
                  situation: e.situation,
                  primaryText: e.primaryText,
                })),
            }),
          },
        ],
      },
      RefactorPlanSchema,
    )
    return { plan }
  },

  coachReply: async (payload: {
    scopeLabel: string
    expressionIds: string[]
    history: CoachMessage[]
    userUtterance?: string
    crossScenario?: boolean
  }) => {
    const [settings, tree] = await Promise.all([idbReadSettings(), idbReadTree()])
    const config = resolveClientLlm(settings)
    const langMeta = TARGET_LANGUAGE_META[settings.targetLanguage]
    const idSet = new Set(payload.expressionIds)
    const userSituations = tree.expressions
      .filter((e) => idSet.has(e.id))
      .slice(0, 6)
      .map((e) => e.situation.trim())
      .filter(Boolean)
    const situationHint =
      userSituations.length > 0
        ? `\nThe user is practicing how to handle these moments (DO NOT quote or recite any script; use this ONLY to understand who the user is so you play the opposite side): ${userSituations.join(' / ')}.`
        : ''
    const userTurns =
      payload.history.filter((m) => m.role === 'user').length + (payload.userUtterance ? 1 : 0)
    const modePrompt = payload.crossScenario
      ? `Setting: Start a FRESH, natural everyday chat in a different casual setting related to "${payload.scopeLabel}" so the learner reacts on instinct.`
      : `Setting: A natural, real-life conversation in the scenario "${payload.scopeLabel}".`
    const wrapUpHint =
      userTurns >= 4
        ? '\n- This is the final turn: react naturally to what the user just said, then wrap up and say goodbye casually so the chat ends smoothly.'
        : ''

    // 始终保留开场 user 触发句，保证严格的 system → user → assistant → user 交替，避免模型上下文失焦
    const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
      {
        role: 'system',
        content: `You are a real native ${langMeta.englishName} speaking partner in a short 3-to-5-turn spoken conversation.
${modePrompt}${situationHint}

CRITICAL ROLE ASSIGNMENT:
- The USER is the protagonist of "${payload.scopeLabel}" (e.g., the customer ordering coffee/food, the hotel guest, the passenger, the person asking for help or apologizing).
- YOU MUST play the COUNTERPART on the opposite side (e.g., the barista/server/clerk/receptionist/driver welcoming and serving the user, or the colleague/friend responding to the user). NEVER steal the user's role (e.g., in a coffee shop, YOU are the barista taking their order, NEVER a customer ordering coffee).
- Your very first opening line must immediately establish your counterpart role so the user knows how to respond (for example, as a barista: greeting them and asking what they'd like to order).

${settings.targetLanguage === 'en' ? ENGLISH_SPOKEN_BASELINE : `Speak ONLY natural everyday ${langMeta.englishName} (${langMeta.nativeLabel}), avoiding textbook stiffness.`}

Strict conversation rules:
- FIRST AND FOREMOST, directly respond to the specific content of what the user JUST said. Never ignore their message or force them onto a canned script.
- NEVER repeat a greeting, question, or topic you already asked in earlier turns. Always move the conversation forward naturally.
- Reply ONLY in natural spoken ${langMeta.englishName} (1 to 2 short sentences max).
- No grammar explanations, no Chinese, no bullet points, no emojis.${wrapUpHint}`,
      },
      {
        role: 'user',
        content: 'Start the conversation naturally with 1 short, vivid opening line.',
      },
    ]

    for (const msg of payload.history) {
      messages.push({ role: msg.role === 'coach' ? 'assistant' : 'user', content: msg.text })
    }
    if (payload.userUtterance) {
      messages.push({ role: 'user', content: payload.userUtterance })
    }

    const reply = await clientChatComplete({ config, messages, temperature: 0.7 })
    return { reply, turnIndex: userTurns, suggestedEnd: userTurns >= 4 }
  },

  coachSummarize: async (payload: {
    scopeLabel: string
    history: CoachMessage[]
    expressionIds?: string[]
  }): Promise<{ overallFeedback: string; gaps: CoachSummaryGap[] }> => {
    const [settings, tree] = await Promise.all([idbReadSettings(), idbReadTree()])
    const config = resolveClientLlm(settings)
    const langMeta = TARGET_LANGUAGE_META[settings.targetLanguage]
    const transcript = payload.history
      .map((m) => `${m.role === 'coach' ? 'Partner' : 'Learner'}: ${m.text}`)
      .join('\n')
    const learnedList =
      payload.expressionIds && payload.expressionIds.length > 0
        ? tree.expressions
            .filter((e) => payload.expressionIds!.includes(e.id))
            .slice(0, 10)
            .map((e) => `- (${e.situation}) ${e.primaryText}`)
            .join('\n')
        : ''
    const spokenRule =
      settings.targetLanguage === 'en'
        ? ENGLISH_SPOKEN_BASELINE
        : `【目标语种口语底线（${langMeta.label} · ${langMeta.nativeLabel}）】\n- 仅给出最自然地道的${langMeta.spokenHint}，避免生硬书面翻译。`
    return clientChatJson(
      {
        config,
        temperature: 0.3,
        messages: [
          {
            role: 'system',
            content: `你是务实的${langMeta.label}口语复盘教练。阅读这段纯语音对练记录，给出：
1. overallFeedback：1 句具体直白的简体中文点评（说完就停）；
2. gaps：最多 3 条可以更地道的${langMeta.label}表达（若学习者卡壳处恰好在“已学表达参考”里有现成句子，可优先提醒复用），每条 {"whatYouSaid":"原话","naturalWay":"更地道的${langMeta.label}整句","reason":"一句大白话说明差别"}。
${spokenRule}
${CHINESE_PLAIN_BASELINE}
严格返回 JSON：{"overallFeedback":"...","gaps":[...]}`,
          },
          {
            role: 'user',
            content: `场景范围：${payload.scopeLabel}${learnedList ? `\n已学表达参考：\n${learnedList}` : ''}\n对话记录：\n${transcript}`,
          },
        ],
      },
      CoachSummaryResultSchema,
    )
  },

  synthesizeSpeech: async (
    text: string,
  ): Promise<{ cacheKey: string; audioUrl: string; cached: boolean }> => {
    const cleanText = text.trim()
    if (!cleanText) throw new Error('配音文本不能为空')
    const settings = await idbReadSettings()
    const baseUrl = cleanUrl(settings.tts.baseUrl || settings.llm.baseUrl, 'https://api.deepseek.com/v1')
    const apiKey = (settings.tts.apiKey || settings.llm.apiKey).trim()
    const useDeepSeek = isDeepSeekEndpoint(baseUrl)
    const voice = useDeepSeek
      ? settings.tts.voice === 'tide'
        ? 'tide'
        : 'stella'
      : settings.tts.voice.trim() || 'alloy'
    const format = useDeepSeek ? 'wav' : 'mp3'
    const cacheKey = `v3|${settings.targetLanguage}|${cleanText}|${voice}|${format}`

    const existingUrl = audioBlobUrlCache.get(cacheKey)
    if (existingUrl) return { cacheKey, audioUrl: existingUrl, cached: true }

    const cachedBlob = await idbReadAudio(cacheKey)
    if (cachedBlob) {
      const url = URL.createObjectURL(cachedBlob)
      audioBlobUrlCache.set(cacheKey, url)
      return { cacheKey, audioUrl: url, cached: true }
    }

    if (!apiKey) throw new Error('请先在设置中配置 API Key 以启用语音合成')

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    }

    const res = useDeepSeek
      ? await CapacitorHttp.post({
          url: `${baseUrl}/tools/tts`,
          headers,
          data: {
            text: cleanText,
            voice_id: voice,
            format: 'wav',
            filter_markdown: true,
          },
          responseType: 'arraybuffer',
        })
      : await CapacitorHttp.post({
          url: `${baseUrl}/audio/speech`,
          headers,
          data: {
            model: settings.tts.model.trim() || 'tts-1',
            input: cleanText,
            voice,
            response_format: 'mp3',
          },
          responseType: 'arraybuffer',
        })

    if (res.status < 200 || res.status >= 300) {
      throw new Error(`语音合成失败（HTTP ${res.status}）`)
    }
    if (typeof res.data !== 'string' || !res.data) {
      throw new Error('语音合成返回空音频')
    }
    const rawBytes = base64ToUint8Array(res.data)
    if (rawBytes.byteLength === 0) throw new Error('语音合成返回空音频')

    const finalBytes = useDeepSeek ? patchStreamingWavBytes(rawBytes) : rawBytes
    const blob = new Blob([finalBytes as BlobPart], {
      type: useDeepSeek ? 'audio/wav' : 'audio/mpeg',
    })
    await idbWriteAudio(cacheKey, blob)
    const url = URL.createObjectURL(blob)
    audioBlobUrlCache.set(cacheKey, url)
    return { cacheKey, audioUrl: url, cached: false }
  },

  transcribeAudio: async (audioBlob: Blob): Promise<{ text: string }> => {
    const settings = await idbReadSettings()
    const baseUrl = cleanUrl(settings.stt.baseUrl || settings.llm.baseUrl, 'https://api.deepseek.com/v1')
    const apiKey = (settings.stt.apiKey || settings.llm.apiKey).trim()
    if (!apiKey) throw new Error('请先在设置中配置 API Key 以启用语音识别')

    const useDeepSeek = isDeepSeekEndpoint(baseUrl)
    const form = new FormData()
    form.append('file', audioBlob, 'speech.wav')
    if (!useDeepSeek) {
      form.append('model', settings.stt.model.trim() || 'whisper-1')
      form.append('language', TARGET_LANGUAGE_META[settings.targetLanguage].sttCode)
    }
    const endpoint = useDeepSeek ? `${baseUrl}/tools/asr` : `${baseUrl}/audio/transcriptions`
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
    })
    if (!res.ok) throw new Error(`语音识别失败（HTTP ${res.status}）`)
    const payload = (await res.json()) as { text?: string }
    const text = (payload.text ?? '').trim()
    if (!text) throw new Error('未识别到清晰语音，请靠近麦克风重试')
    return { text }
  },

  getSettings: async () => {
    const raw = await idbReadSettings()
    return {
      settings: {
        ...raw,
        llm: { ...raw.llm, apiKey: maskSecret(raw.llm.apiKey) },
        auxLlm: { ...raw.auxLlm, apiKey: maskSecret(raw.auxLlm.apiKey) },
        tts: { ...raw.tts, apiKey: maskSecret(raw.tts.apiKey) },
        stt: { ...raw.stt, apiKey: maskSecret(raw.stt.apiKey) },
      },
      hasKeys: {
        llm: Boolean(raw.llm.apiKey),
        auxLlm: Boolean(raw.auxLlm.apiKey),
        tts: Boolean(raw.tts.apiKey),
        stt: Boolean(raw.stt.apiKey),
      },
    }
  },

  saveSettings: async (incoming: AppSettings) => {
    const current = await idbReadSettings()
    const keepIfMasked = (nextVal: string, prevVal: string) =>
      nextVal.includes('••••') ? prevVal : nextVal.trim()
    await idbWriteSettings({
      ...incoming,
      llm: { ...incoming.llm, apiKey: keepIfMasked(incoming.llm.apiKey, current.llm.apiKey) },
      auxLlm: {
        ...incoming.auxLlm,
        apiKey: keepIfMasked(incoming.auxLlm.apiKey, current.auxLlm.apiKey),
      },
      tts: { ...incoming.tts, apiKey: keepIfMasked(incoming.tts.apiKey, current.tts.apiKey) },
      stt: { ...incoming.stt, apiKey: keepIfMasked(incoming.stt.apiKey, current.stt.apiKey) },
    })
    return { ok: true }
  },

  testLlmConnection: async (incoming: AppSettings) => {
    const current = await idbReadSettings()
    const resolvedKey = incoming.llm.apiKey.includes('••••')
      ? current.llm.apiKey
      : incoming.llm.apiKey.trim()
    const config = resolveClientLlm({
      ...incoming,
      llm: { ...incoming.llm, apiKey: resolvedKey },
    })
    const start = Date.now()
    await clientChatComplete({
      config,
      temperature: 0,
      messages: [{ role: 'user', content: 'Reply OK' }],
    })
    return { ok: true, latencyMs: Date.now() - start, model: config.model }
  },

  fetchLlmModels: async (incoming: AppSettings): Promise<{ models: string[] }> => {
    const current = await idbReadSettings()
    const resolvedKey = incoming.llm.apiKey.includes('••••')
      ? current.llm.apiKey
      : incoming.llm.apiKey.trim()
    const config = resolveClientLlm({
      ...incoming,
      llm: { ...incoming.llm, apiKey: resolvedKey },
    })
    if (config.provider === 'gemini') {
      const res = await fetch(`${config.baseUrl}/models?key=${encodeURIComponent(config.apiKey)}`)
      if (!res.ok) throw new Error(`获取模型列表失败（HTTP ${res.status}）`)
      const payload = (await res.json()) as { models?: Array<{ name?: string }> }
      return {
        models: (payload.models ?? [])
          .map((m) => (m.name ?? '').replace(/^models\//, '').trim())
          .filter(Boolean)
          .sort(),
      }
    }
    const headers: Record<string, string> = {}
    if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`
    if (config.provider === 'anthropic') {
      headers['x-api-key'] = config.apiKey
      headers['anthropic-version'] = '2023-06-01'
    }
    const res = await fetch(`${config.baseUrl}/models`, { headers })
    if (!res.ok) throw new Error(`获取模型列表失败（HTTP ${res.status}）`)
    const payload = (await res.json()) as { data?: Array<{ id?: string }> }
    return {
      models: (payload.data ?? [])
        .map((m) => (m.id ?? '').trim())
        .filter(Boolean)
        .sort(),
    }
  },

  importTree: async (tree: TreeStoreData) => {
    const saved = await idbWriteTree(tree)
    return buildSnapshot(saved)
  },
}
