import { z } from 'zod'
import { ALL_LOGIC_TAGS, DIFF_LOGIC_TAGS, SAME_LOGIC_TAG } from './logic-tags.js'

/**
 * 共享领域契约与 Zod Schema（前后端与持久化唯一事实源）
 * 设计意图：严格对齐产品不变量——
 * 1. 掌握状态极简二元：learning（待巩固）/ mastered（已掌握）
 * 2. 同事项表达采用「1 首选管说 + N 备选管听」
 * 3. 「看结构」采用对称总分结构：中英差异/中英一致（1~2 个）+ 顺向意群拆解
 * 4. 物理场景为唯一主树；心理触发条件（intent）可选，不强凑
 */

export const MasteryStatusSchema = z.enum(['learning', 'mastered'])
export type MasteryStatus = z.infer<typeof MasteryStatusSchema>

export const ExpressionVariantSchema = z.object({
  id: z.string().min(1),
  text: z.string().min(1),
  toneHint: z.string().default(''), // 例如：更随口，适合铁哥们 / 更客气正式；首选互换落入备选时可留空
})
export type ExpressionVariant = z.infer<typeof ExpressionVariantSchema>

export const ForwardChunkSchema = z.object({
  chunk: z.string().min(1), // 英文顺向意群片段
  role: z.string().min(1), // 在英文镜头顺序里的具体角色与说明
})
export type ForwardChunk = z.infer<typeof ForwardChunkSchema>

export const LogicAnalysisItemSchema = z.object({
  polarity: z.enum(['diff', 'same']),
  tag: z.enum(ALL_LOGIC_TAGS),
  /**
   * 对称抽象逻辑短语：
   * - diff 时通常与 tag 一致（如「说状态，不说动作」）
   * - same 时为具体的中英一致推进结构（如「谁 + 动作 + 对象」）
   */
  abstractLogic: z.string().min(1),
})
export type LogicAnalysisItem = z.infer<typeof LogicAnalysisItemSchema>

export const ExpressionStructureSchema = z.object({
  englishNote: z.string().default(''), // 兼容旧数据；不再强求每句生成
  logicItems: z.array(LogicAnalysisItemSchema).max(2).default([]), // 宁缺毋滥：仅在确有明显中英思维差异时填 1~2 个固定标签，中英一致留空 []
  logicTip: z.string().optional(), // 1 句 ≤25 字大白话点破中英思维差异（仅 diff 时有值）
  forwardChunks: z.array(ForwardChunkSchema).max(6).default([]), // 兼容旧数据，可选
  socialTip: z.string().optional(), // 兼容旧数据，可选
})
export type ExpressionStructure = z.infer<typeof ExpressionStructureSchema>

export const IntentMetaSchema = z.object({
  category: z.string().min(1), // 抽象意图归类，如「婉拒」「礼貌提要求」「缓和语气」
  trigger: z.string().min(1), // 1 句具体心理触发条件描述
})
export type IntentMeta = z.infer<typeof IntentMetaSchema>

export const ExpressionItemSchema = z.object({
  id: z.string().min(1),
  scenarioNodeId: z.string().min(1), // 唯一物理场景户籍
  situation: z.string().min(1), // 该场景下具体要说的事（如「要求少冰」「婉拒今晚约饭」）
  primaryText: z.string().min(1), // 首选表达（管说）
  variants: z.array(ExpressionVariantSchema).max(4).default([]), // 备选说法（管听）
  intent: IntentMetaSchema.nullable().default(null), // 心理触发条件（有则标，无则 null）
  structure: ExpressionStructureSchema, // 默认折叠的「看结构」
  mastery: MasteryStatusSchema.default('learning'),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type ExpressionItem = z.infer<typeof ExpressionItemSchema>

export const ScenarioNodeSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  parentId: z.string().nullable(), // null 为一级大场景，非 null 为子场景
  description: z.string().default(''),
  mapScenarioId: z.string().nullable().default(null), // 若源自内置地图，记录来源 ID 以便去重推荐
  order: z.number().int().default(0),
  createdAt: z.string(),
})
export type ScenarioNode = z.infer<typeof ScenarioNodeSchema>

export const TreeStoreDataSchema = z.object({
  version: z.literal(1),
  updatedAt: z.string(),
  nodes: z.array(ScenarioNodeSchema),
  expressions: z.array(ExpressionItemSchema),
})
export type TreeStoreData = z.infer<typeof TreeStoreDataSchema>

// 内置高频场景参考地图（未点亮蓝图）
export const MapMicroScenarioSchema = z.object({
  id: z.string().min(1),
  categoryId: z.string().min(1),
  categoryName: z.string().min(1),
  name: z.string().min(1),
  description: z.string().min(1),
  priority: z.number().int().min(1).max(3).default(2),
})
export type MapMicroScenario = z.infer<typeof MapMicroScenarioSchema>

export const ScenarioMapSchema = z.object({
  version: z.literal(1),
  categories: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string().min(1),
      description: z.string(),
      scenarios: z.array(
        z.object({
          id: z.string().min(1),
          name: z.string().min(1),
          description: z.string().min(1),
          priority: z.number().int().min(1).max(3),
        }),
      ),
    }),
  ),
})
export type ScenarioMap = z.infer<typeof ScenarioMapSchema>

// 双视角统计投影结构
export interface IntentProjectionGroup {
  category: string
  totalCount: number
  learningCount: number
  masteredCount: number
  expressionIds: string[]
}

export interface LogicProjectionGroup {
  tag: (typeof ALL_LOGIC_TAGS)[number]
  polarity: 'diff' | 'same'
  totalCount: number
  expressionIds: string[]
}

// 推荐 API 结果
export const RecommendationResultSchema = z.object({
  scenario: MapMicroScenarioSchema,
  reason: z.string().min(1),
  source: z.enum(['llm', 'heuristic']),
})
export type RecommendationResult = z.infer<typeof RecommendationResultSchema>

// 园丁 Agent 生成草稿（用于点亮场景或随时捕捉，经用户勾选确认后再入库）
export const GeneratedExpressionDraftSchema = z.object({
  situation: z.string().min(1),
  primaryText: z.string().min(1),
  variants: z
    .array(
      z.object({
        text: z.string().min(1),
        toneHint: z.string().default(''),
      }),
    )
    .max(3)
    .default([]),
  intent: IntentMetaSchema.nullable().default(null),
  structure: ExpressionStructureSchema,
})
export type GeneratedExpressionDraft = z.infer<typeof GeneratedExpressionDraftSchema>

export const CaptureSuggestionSchema = z.object({
  suggestedParentName: z.string().min(1),
  suggestedScenarioName: z.string().min(1),
  existingScenarioNodeId: z.string().nullable().default(null),
  draft: GeneratedExpressionDraftSchema,
})
export type CaptureSuggestion = z.infer<typeof CaptureSuggestionSchema>

export const UpdateExpressionInputSchema = z.object({
  situation: z.string().min(1),
  primaryText: z.string().min(1),
  variants: z
    .array(
      z.object({
        id: z.string().min(1).optional(),
        text: z.string().min(1),
        toneHint: z.string().default(''),
      }),
    )
    .max(4)
    .optional(),
})
export type UpdateExpressionInput = z.infer<typeof UpdateExpressionInputSchema>

export const ExtractCorpusResultSchema = z.object({
  suggestedParentName: z.string().min(1),
  suggestedScenarioName: z.string().min(1),
  existingScenarioNodeId: z.string().nullable().default(null),
  drafts: z.array(GeneratedExpressionDraftSchema).min(1).max(6),
})
export type ExtractCorpusResult = z.infer<typeof ExtractCorpusResultSchema>

// 树重构建议预览（预览 → 用户确认后才由确定性代码落盘）
export const RefactorOperationSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('create_node'),
    tempId: z.string().min(1),
    name: z.string().min(1),
    parentId: z.string().nullable(),
    description: z.string().default(''),
  }),
  z.object({
    type: z.literal('rename_node'),
    nodeId: z.string().min(1),
    newName: z.string().min(1),
  }),
  z.object({
    type: z.literal('move_expression'),
    expressionId: z.string().min(1),
    targetScenarioNodeId: z.string().min(1), // 可为已有 nodeId 或上面 create_node 的 tempId
  }),
])
export type RefactorOperation = z.infer<typeof RefactorOperationSchema>

export const RefactorPlanSchema = z.object({
  summary: z.string().min(1),
  operations: z.array(RefactorOperationSchema),
})
export type RefactorPlan = z.infer<typeof RefactorPlanSchema>

// 纯语音情景对练契约
export const CoachMessageSchema = z.object({
  role: z.enum(['coach', 'user']),
  text: z.string().min(1),
  timestamp: z.string(),
})
export type CoachMessage = z.infer<typeof CoachMessageSchema>

export const CoachSummaryGapSchema = z.object({
  whatYouSaid: z.string(),
  naturalWay: z.string().min(1),
  reason: z.string().min(1),
})
export type CoachSummaryGap = z.infer<typeof CoachSummaryGapSchema>

// 本地模型与语音配置契约
export const LLMProviderSchema = z.enum(['auto', 'openai', 'gemini', 'anthropic'])
export type LLMProvider = z.infer<typeof LLMProviderSchema>

export const ThemeIdSchema = z.preprocess((val) => {
  if (val === 'light') return 'porcelain-blue'
  if (val === 'dark') return 'yao-stone'
  return val
}, z.enum(['porcelain-blue', 'yao-stone', 'song-smoke', 'deep-plum']))

export const TARGET_LANGUAGES = ['en', 'ja', 'ko', 'es', 'fr', 'de'] as const
export const TargetLanguageSchema = z.enum(TARGET_LANGUAGES)
export type TargetLanguage = z.infer<typeof TargetLanguageSchema>

export const TARGET_LANGUAGE_META: Record<
  TargetLanguage,
  {
    label: string
    nativeLabel: string
    englishName: string
    sttCode: string
    spokenHint: string
  }
> = {
  en: {
    label: '英语',
    nativeLabel: 'English',
    englishName: 'English',
    sttCode: 'en',
    spokenHint: '地道日常美式口语',
  },
  ja: {
    label: '日语',
    nativeLabel: '日本語',
    englishName: 'Japanese',
    sttCode: 'ja',
    spokenHint: '自然日常日语口语（按场合合理使用礼貌体/简体，避免教科书腔）',
  },
  ko: {
    label: '韩语',
    nativeLabel: '한국어',
    englishName: 'Korean',
    sttCode: 'ko',
    spokenHint: '自然日常韩语口语（优先常用해요体，避免生硬书面语）',
  },
  es: {
    label: '西班牙语',
    nativeLabel: 'Español',
    englishName: 'Spanish',
    sttCode: 'es',
    spokenHint: '自然日常西班牙语口语（简洁地道，避免书面长句）',
  },
  fr: {
    label: '法语',
    nativeLabel: 'Français',
    englishName: 'French',
    sttCode: 'fr',
    spokenHint: '自然日常法语口语（贴近母语者日常表达，避免过分正式书面语）',
  },
  de: {
    label: '德语',
    nativeLabel: 'Deutsch',
    englishName: 'German',
    sttCode: 'de',
    spokenHint: '自然日常德语口语（简洁直白，贴近日常交流）',
  },
}

export const AppSettingsSchema = z.object({
  llm: z.object({
    provider: LLMProviderSchema.default('auto'),
    baseUrl: z.string().default('https://api.openai.com/v1'),
    apiKey: z.string().default(''),
    model: z.string().default('gpt-4o-mini'),
  }),
  auxLlm: z.object({
    enabled: z.boolean().default(false),
    provider: LLMProviderSchema.default('auto'),
    baseUrl: z.string().default(''),
    apiKey: z.string().default(''),
    model: z.string().default(''),
  }),
  tts: z.object({
    baseUrl: z.string().default(''),
    apiKey: z.string().default(''),
    model: z.string().default('tts-1'),
    voice: z.string().default('alloy'),
  }),
  stt: z.object({
    baseUrl: z.string().default(''),
    apiKey: z.string().default(''),
    model: z.string().default('whisper-1'),
  }),
  theme: ThemeIdSchema.default('porcelain-blue'),
  showRecommendationReason: z.boolean().default(true),
  targetLanguage: TargetLanguageSchema.default('en'),
})
export type AppSettings = z.infer<typeof AppSettingsSchema>

export {
  DIFF_LOGIC_TAGS,
  SAME_LOGIC_TAG,
  ALL_LOGIC_TAGS,
  LOGIC_TAG_META,
  CEFR_INTENT_CATEGORIES,
  CEFR_INTENT_META,
  normalizeIntentCategory,
  type LogicTag,
  type DiffLogicTag,
  type SameLogicTag,
  type CefrIntentCategory,
  type CefrIntentMeta,
} from './logic-tags.js'
