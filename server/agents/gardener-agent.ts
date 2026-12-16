import { z } from 'zod'
import {
  ALL_LOGIC_TAGS,
  CEFR_INTENT_CATEGORIES,
  CaptureSuggestionSchema,
  DIFF_LOGIC_TAGS,
  ExpressionStructureSchema,
  ExtractCorpusResultSchema,
  GeneratedExpressionDraftSchema,
  RefactorPlanSchema,
  SAME_LOGIC_TAG,
  TARGET_LANGUAGE_META,
  normalizeIntentCategory,
  type CaptureSuggestion,
  type ExpressionStructure,
  type ExtractCorpusResult,
  type GeneratedExpressionDraft,
  type LogicTag,
  type RefactorPlan,
  type TargetLanguage,
  type TreeStoreData,
} from '../../shared/types.js'
import { chatComplete, chatCompleteJson } from '../llm/client.js'
import { loadPrimaryLLMConfig } from '../llm/config-factory.js'
import { CHINESE_PLAIN_BASELINE, ENGLISH_SPOKEN_BASELINE } from '../prompts/baseline.js'
import { DEFAULT_DATA_DIR, readRawSettings } from '../storage/json-store.js'

/**
 * 园丁 Agent（专职内容生成与树重构建议，无联网、无直接落盘权限）
 * 严格遵循产品规范：
 * 1. 每条表达：1 首选（管说）+ 1~2 备选（管听）
 * 2. 极简英文 B1 理解，绝不给整句优美中文意译
 * 3. 对称总分逻辑拆解：1~2 个 5+1 固定标签 + 顺向意群拆解
 * 4. 心理触发条件仅在确有跨场景交际心理时标注，纯事务表达设 null
 */

function buildGardenerStyleRules(lang: TargetLanguage): string {
  const meta = TARGET_LANGUAGE_META[lang]
  const isEnglish = lang === 'en'
  const spokenBaseline = isEnglish
    ? ENGLISH_SPOKEN_BASELINE
    : `【目标语种口语底线（${meta.label} · ${meta.nativeLabel}）】
- 只生成最自然地道的${meta.spokenHint}。
- 贴近母语者真实生活脱口而出的整句，严禁翻译腔和冗长书面句。`

  const logicItemsRule = isEnglish
    ? `     - logicItems（可选，宁缺毋滥）：仅当这句话明显命中以下 6 个中英思维差异标签之一时：[${DIFF_LOGIC_TAGS.join('、')}]，才填 1~2 项 {"polarity":"diff","tag":"严格取上述6个标签之一","abstractLogic":"与tag完全相同"}；若未命中这 6 项，直接返回空数组 []，严禁自创标签词！`
    : `     - logicItems：非英语语种直接返回空数组 []（差异说明写在 logicTip 即可）。`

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
     仅当该表达背后有明确交际功能时填 {"category":"严格取上述6个词之一","trigger":"1句极短说明"}，严禁自造其他分类词；纯事务句可设 null。
   - structure（每条表达必须提供顺向拆块与一句话逻辑，帮学习者戒掉倒序翻译）：
     - forwardChunks（必填）：把 primaryText 按母语说话的顺向思维顺序拆成 2~4 个意群对象，每项 {"chunk":"目标语原词切分","role":"2~4字镜头角色"}（严禁整句翻译）。
     - logicTip（必填）：1 句不超过 30 字的简体中文大白话，点破“母语者为什么这样组织这句话 / 哪个词块是灵魂”（不逐字翻译，不堆砌语法术语）。
${logicItemsRule}
     - englishNote 留空字符串即可。
`
}

const ScenarioDraftBatchSchema = z.object({
  expressions: z.array(GeneratedExpressionDraftSchema).min(1).max(6),
})

/**
 * 归一化模型返回的 5+1 逻辑标签（兼容模型偶发漏逗号、空格或近义表述，防止误判失败）
 */
export function normalizeLogicTag(rawTag: unknown, rawPolarity?: unknown): LogicTag {
  if (typeof rawTag === 'string') {
    const cleaned = rawTag.replace(/[\s，,。、·•\-_]/g, '')
    for (const tag of ALL_LOGIC_TAGS) {
      if (tag.replace(/[\s，,]/g, '') === cleaned) return tag
    }
    if (cleaned.includes('特写') || cleaned.includes('拉远') || cleaned.includes('重点在前') || cleaned.includes('补丁')) {
      return '先特写，再拉远'
    }
    if (cleaned.includes('方向') || cleaned.includes('小动词')) {
      return '动作带方向'
    }
    if (cleaned.includes('物') && (cleaned.includes('主角') || cleaned.includes('主语'))) {
      return '让物当主角'
    }
    if (cleaned.includes('退一步') || cleaned.includes('客气') || cleaned.includes('委婉') || cleaned.includes('过去')) {
      return '退一步表客气'
    }
    if (cleaned.includes('状态')) {
      return '说状态，不说动作'
    }
    if (cleaned.includes('被动') || cleaned.includes('受事') || cleaned.includes('结果')) {
      return '被动看结果'
    }
    if (cleaned.includes('一致')) {
      return SAME_LOGIC_TAG
    }
  }
  return rawPolarity === 'diff' ? DIFF_LOGIC_TAGS[0] : SAME_LOGIC_TAG
}

function normalizeDraft(draft: unknown): unknown {
  if (!draft || typeof draft !== 'object') return draft
  const d = draft as Record<string, unknown>
  const rawStructure = d.structure && typeof d.structure === 'object' ? (d.structure as Record<string, unknown>) : {}
  const rawItems = Array.isArray(rawStructure.logicItems) ? rawStructure.logicItems : []

  // 严格把关：只保留 5 个固定中英差异标签，且强制 abstractLogic === tag，封死模型胡编野标签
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

  // 严格把关意图归类：仅允许落入 CEFR 6 大交际功能枚举，防止标签爆炸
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

  // 归一化 variants：兼容空 toneHint 或超过 3 条
  const rawVariants = Array.isArray(d.variants) ? d.variants : []
  const variants = rawVariants
    .slice(0, 3)
    .map((v) => {
      if (typeof v === 'string' && v.trim()) {
        return { text: v.trim(), toneHint: '' }
      }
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

export async function generateScenarioExpressions(
  input: { categoryName: string; scenarioName: string; description: string },
  dataDir: string = DEFAULT_DATA_DIR,
): Promise<GeneratedExpressionDraft[]> {
  const [config, settings] = await Promise.all([
    loadPrimaryLLMConfig(dataDir),
    readRawSettings(dataDir),
  ])
  const result = await chatCompleteJson(
    {
      config,
      temperature: 0.5,
      messages: [
        { role: 'system', content: buildGardenerStyleRules(settings.targetLanguage) },
        {
          role: 'user',
          content: `请为完整真实生活场景「${input.categoryName} → ${input.scenarioName}」（场景流：${input.description}）生成 4 条按真实对话推进顺序串联的地道口语表达（例如：1. 开场起手 → 2. 承接回应 → 3. 展开互动 → 4. 自然收尾）。
禁止生成 4 句意思雷同的同义替换，每一条必须推进对话进入下一步！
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
  return result.expressions
}

export async function captureThought(
  input: { userInput: string; tree: TreeStoreData },
  dataDir: string = DEFAULT_DATA_DIR,
): Promise<CaptureSuggestion> {
  const [config, settings] = await Promise.all([
    loadPrimaryLLMConfig(dataDir),
    readRawSettings(dataDir),
  ])
  const existingTreeSummary = input.tree.nodes.map((n) => ({
    id: n.id,
    name: n.name,
    parentId: n.parentId,
  }))

  return chatCompleteJson(
    {
      config,
      temperature: 0.4,
      messages: [
        { role: 'system', content: buildGardenerStyleRules(settings.targetLanguage) },
        {
          role: 'user',
          content: `用户随手捕捉了一段中文想法或喜欢的英文台词：
「${input.userInput}」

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
      const matchedNode = existingId ? input.tree.nodes.find((n) => n.id === existingId) : undefined
      const matchedParent = matchedNode?.parentId
        ? input.tree.nodes.find((n) => n.id === matchedNode.parentId)
        : undefined

      const suggestedScenarioName =
        (typeof obj.suggestedScenarioName === 'string' && obj.suggestedScenarioName.trim()) ||
        matchedNode?.name ||
        '随手记'
      const suggestedParentName =
        (typeof obj.suggestedParentName === 'string' && obj.suggestedParentName.trim()) ||
        matchedParent?.name ||
        matchedNode?.name ||
        '日常社交'

      return {
        ...obj,
        existingScenarioNodeId: matchedNode ? matchedNode.id : null,
        suggestedParentName,
        suggestedScenarioName,
        draft: normalizeDraft(obj.draft),
      }
    },
  )
}

export async function suggestRefactorPlan(
  input: { nodeId: string; instruction?: string; tree: TreeStoreData },
  dataDir: string = DEFAULT_DATA_DIR,
): Promise<RefactorPlan> {
  const config = await loadPrimaryLLMConfig(dataDir)
  const targetNode = input.tree.nodes.find((n) => n.id === input.nodeId)
  if (!targetNode) throw new Error('待整理场景不存在')

  const childIds = new Set([
    targetNode.id,
    ...input.tree.nodes.filter((n) => n.parentId === targetNode.id).map((n) => n.id),
  ])
  const relatedNodes = input.tree.nodes.filter((n) => childIds.has(n.id))
  const relatedExprs = input.tree.expressions
    .filter((e) => childIds.has(e.scenarioNodeId))
    .map((e) => ({
      id: e.id,
      scenarioNodeId: e.scenarioNodeId,
      situation: e.situation,
      primaryText: e.primaryText,
      intent: e.intent?.category ?? null,
    }))

  return chatCompleteJson(
    {
      config,
      temperature: 0.3,
      messages: [
        {
          role: 'system',
          content: `你是英语场景目录整理助手。你只提出清晰的场景拆分、合并或重命名建议（保持 2~3 层扁平结构），绝不删除任何表达。
重要原则：
- 严禁按“电梯/茶水间/门口”等与表达本身无关的琐碎地点把一个紧凑场景硬拆成每组仅 1~2 句的碎片子节点（这会增加大脑无用记忆负担）。
- 若当前分支本身已经清晰紧凑、无需拆分，直接返回 "operations": [] 并在 summary 中说明“当前分类已清晰，无需拆分”。
严格返回 JSON：
{
  "summary": "一句话说明整理思路",
  "operations": [
    {"type":"create_node","tempId":"tmp-1","name":"新子场景名","parentId":"已有父节点ID","description":"简短描述"},
    {"type":"rename_node","nodeId":"已有节点ID","newName":"新名称"},
    {"type":"move_expression","expressionId":"expr-xxx","targetScenarioNodeId":"tmp-1或已有节点ID"}
  ]
}`,
        },
        {
          role: 'user',
          content: JSON.stringify({
            targetNode,
            userInstruction: input.instruction?.trim() || '帮我把这根分支下的表达理顺、按具体生活情境拆清楚',
            relatedNodes,
            relatedExprs,
          }),
        },
      ],
    },
    RefactorPlanSchema,
  )
}

/**
 * 为单条已有表达补全顺向意群拆块、一句话逻辑点破与 6 维中英差异标签
 */
export async function explainExpressionStructure(
  input: { primaryText: string; situation: string },
  dataDir = DEFAULT_DATA_DIR,
): Promise<ExpressionStructure> {
  const [config, settings] = await Promise.all([
    loadPrimaryLLMConfig(dataDir),
    readRawSettings(dataDir),
  ])
  const langMeta = TARGET_LANGUAGE_META[settings.targetLanguage]
  const logicItemHint =
    settings.targetLanguage === 'en'
      ? `- logicItems（可选）：仅当明显命中以下 6 个固定标签之一时：[${DIFF_LOGIC_TAGS.join('、')}]，才填 1~2 项 {"polarity":"diff","tag":"标签名","abstractLogic":"标签名"}；未命中返回 []。`
      : `- logicItems：返回空数组 []。`
  const raw = await chatCompleteJson(
    {
      config,
      temperature: 0.3,
      messages: [
        {
          role: 'system',
          content: `你是${langMeta.label}口语表达逻辑拆解助手。
${CHINESE_PLAIN_BASELINE}
请对给定${langMeta.label}整句输出顺向拆块与一句话逻辑点破：
- forwardChunks（必填）：把整句按母语说话的顺向思维顺序拆成 2~4 个意群对象，每项 {"chunk":"原词切分","role":"2~4字镜头角色"}（不逐字翻译）。
- logicTip（必填）：1 句不超过 30 字的简体中文大白话，点破“母语者为什么这样组织这句话 / 哪个词块是灵魂”（不逐字翻译，不讲语法黑话）。
${logicItemHint}
严格返回 JSON：{"forwardChunks":[{"chunk":"...","role":"..."}],"logicTip":"...","logicItems":[],"englishNote":""}`,
        },
        {
          role: 'user',
          content: JSON.stringify({
            situation: input.situation,
            primaryText: input.primaryText,
          }),
        },
      ],
    },
    z.unknown(),
  )

  const normalized = normalizeDraft({ structure: raw }) as { structure: ExpressionStructure }
  return ExpressionStructureSchema.parse(normalized.structure)
}

/**
 * 从外部语料（美剧台词 / 播客字幕 / 文章段落）批量提炼 3~6 条高价值地道口语表达
 */
export async function extractCorpusExpressions(
  corpusText: string,
  tree: TreeStoreData,
  dataDir = DEFAULT_DATA_DIR,
): Promise<ExtractCorpusResult> {
  const [config, settings] = await Promise.all([
    loadPrimaryLLMConfig(dataDir),
    readRawSettings(dataDir),
  ])
  const existingNodesSummary = tree.nodes.map((n) => ({
    id: n.id,
    name: n.name,
    parentId: n.parentId,
  }))

  const raw = await chatCompleteJson(
    {
      config,
      temperature: 0.4,
      messages: [
        {
          role: 'system',
          content: `${buildGardenerStyleRules(settings.targetLanguage)}
任务：阅读用户粘贴的外部语料（可能是剧集台词、播客转录或文章段落），从中提炼 3~6 条最值得背下来直接开口用的地道口语整句，并判断它们最适合归入哪个物理场景。
- 优先提炼高频、自然、可直接复用的整句（避免过于生僻的专有名词或书面长难句）。
- 若现有场景树里已有合适子场景，将 existingScenarioNodeId 填为其 id，并同时填好 suggestedParentName 和 suggestedScenarioName；否则 existingScenarioNodeId 填 null 并给出合适的大场景名和子场景名。
严格返回 JSON：
{
  "suggestedParentName": "大场景名",
  "suggestedScenarioName": "子场景名",
  "existingScenarioNodeId": null,
  "drafts": [
    {
      "situation": "...",
      "primaryText": "...",
      "variants": [{"text":"...","toneHint":"..."}],
      "intent": null,
      "structure": {
        "englishNote": "",
        "logicItems": [],
        "logicTip": "...",
        "forwardChunks": [{"chunk":"...","role":"..."}]
      }
    }
  ]
}`,
        },
        {
          role: 'user',
          content: JSON.stringify({
            corpusText: corpusText.slice(0, 4000),
            existingNodes: existingNodesSummary,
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

  return ExtractCorpusResultSchema.parse({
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
}

/**
 * 卡片内单轮「问一句」：查生词画面感或追问某个词块/为什么这么说（2~3 句直白大白话，不甩词典长释义）
 */
export async function askExpressionQuestion(
  input: {
    situation: string
    primaryText: string
    variants?: string[]
    question: string
  },
  dataDir = DEFAULT_DATA_DIR,
): Promise<string> {
  const [config, settings] = await Promise.all([
    loadPrimaryLLMConfig(dataDir),
    readRawSettings(dataDir),
  ])
  const langMeta = TARGET_LANGUAGE_META[settings.targetLanguage]
  return chatComplete({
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
        content: `卡片情境：${input.situation}\n首选整句：${input.primaryText}${
          input.variants && input.variants.length > 0
            ? `\n其他说法：${input.variants.join(' / ')}`
            : ''
        }\n用户问题：${input.question}`,
      },
    ],
  })
}
