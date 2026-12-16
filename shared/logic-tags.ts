/**
 * 中英思维差异 6 标签 & CEFR 6 大交际功能意图唯一枚举与元数据（前后端唯一事实源）
 *
 * 学术依据：
 * 1. 中英思维差异 6 标签：源自连淑能《英汉对比研究》（高教社）英汉核心类型学差异 +
 *    Leonard Talmy 卫星框架语言理论（Satellite-framed）+ Brown & Levinson 语用礼貌理论，
 *    专为日常口语高频思维卡点精选 6 维（剔除偏书面写作与传统词形语法维度）。
 * 2. CEFR 6 大交际功能意图：严格采用欧洲委员会 CEFR 奠基文献《Threshold 1990》
 *    （Jan A. van Ek & J.L.M. Trim）的 6 大宏观交际功能（MECE 收敛，杜绝标签爆炸）。
 */

export const DIFF_LOGIC_TAGS = [
  '先特写，再拉远',
  '动作带方向',
  '让物当主角',
  '退一步表客气',
  '说状态，不说动作',
  '被动看结果',
] as const

export type DiffLogicTag = (typeof DIFF_LOGIC_TAGS)[number]

export const SAME_LOGIC_TAG = '中英一致' as const
export type SameLogicTag = typeof SAME_LOGIC_TAG

export const ALL_LOGIC_TAGS = [...DIFF_LOGIC_TAGS, SAME_LOGIC_TAG] as const
export type LogicTag = (typeof ALL_LOGIC_TAGS)[number]

export interface LogicTagMeta {
  tag: LogicTag
  polarity: 'diff' | 'same'
  basis: string
  shortHint: string
  example: string
}

export const LOGIC_TAG_META: Record<LogicTag, LogicTagMeta> = {
  '先特写，再拉远': {
    tag: '先特写，再拉远',
    polarity: 'diff',
    basis: '连淑能《英汉对比研究》· 前重心 / 右分支结构',
    shortHint: '先锁定核心主体、动作或结论，再往后补位置、时间、原因',
    example: 'the hole on the door / I met him at the cafe yesterday',
  },
  '动作带方向': {
    tag: '动作带方向',
    polarity: 'diff',
    basis: 'Leonard Talmy 语言类型学 · 卫星框架语言（Satellite-framed）',
    shortHint: '用基础小动词配空间方向词拼出画面与结果',
    example: 'turn on / give up / figure out / catch up',
  },
  '让物当主角': {
    tag: '让物当主角',
    polarity: 'diff',
    basis: '连淑能《英汉对比研究》· 物称主语 vs 人称主语',
    shortHint: '不总以“我”开头，让事物、事件或 It/That 当主语',
    example: 'Coffee keeps me awake. / That works for me.',
  },
  '退一步表客气': {
    tag: '退一步表客气',
    polarity: 'diff',
    basis: 'Brown & Levinson 语用学 · 负礼貌与情态距离策略',
    shortHint: '把动词往过去时、情态词或否定前置退半步，拉开礼貌心理距离',
    example: "I was wondering... / Could you... / I don't think...",
  },
  '说状态，不说动作': {
    tag: '说状态，不说动作',
    polarity: 'diff',
    basis: '连淑能《英汉对比研究》· 英语静态优势 vs 汉语动态连动',
    shortHint: '用 be + 形容词/介词/名词描述状态，代替中文里的连续动作',
    example: "I'm in. / I'm done. / I'm good. / I'm tied up.",
  },
  '被动看结果': {
    tag: '被动看结果',
    polarity: 'diff',
    basis: '连淑能《英汉对比研究》· 英语高频被动视角 vs 汉语主动/无主句',
    shortHint: '直接从承受者或结果出发，用 be/get + 过去分词描述已发生或既定状态',
    example: "I was told... / It's sold out. / Let's get it done.",
  },
  '中英一致': {
    tag: '中英一致',
    polarity: 'same',
    basis: '常规通用语序',
    shortHint: '语序和推进逻辑与中文一致，顺着直觉说即可',
    example: 'I really like this place.',
  },
}

/* ==================== CEFR《Threshold 1990》6 大交际功能（按意图唯一固定枚举） ==================== */

export const CEFR_INTENT_CATEGORIES = [
  '询问与说明',
  '态度与情绪',
  '请求与协商',
  '社交礼仪',
  '推进与控场',
  '听漏与救场',
] as const

export type CefrIntentCategory = (typeof CEFR_INTENT_CATEGORIES)[number]

export interface CefrIntentMeta {
  category: CefrIntentCategory
  officialEn: string
  description: string
}

export const CEFR_INTENT_META: readonly CefrIntentMeta[] = [
  {
    category: '询问与说明',
    officialEn: 'Imparting & seeking factual information',
    description: '问情况、报进度、描述经历、说明客观事实',
  },
  {
    category: '态度与情绪',
    officialEn: 'Expressing & finding out attitudes',
    description: '赞同与反驳、表达不确定、吐槽累了、共情安慰与喜好',
  },
  {
    category: '请求与协商',
    officialEn: 'Suasion (Deciding on courses of action)',
    description: '礼貌请求、邀约、提建议、婉拒改期、推掉加塞',
  },
  {
    category: '社交礼仪',
    officialEn: 'Socializing',
    description: '打招呼、自我介绍、夸奖与回应、致谢、迟到道歉、告别',
  },
  {
    category: '推进与控场',
    officialEn: 'Structuring discourse',
    description: '自然开场、换话题转场、争取思考时间/缓冲、体面收尾',
  },
  {
    category: '听漏与救场',
    officialEn: 'Communication repair',
    description: '没听清请重复、请放慢、复述确认理解、卡壳补救',
  },
] as const

/**
 * 将模型输出的任意自由意图词归一化到 CEFR 6 大交际功能之一；
 * 无法归类时返回 null，防止侧栏「按意图」标签爆炸。
 */
export function normalizeIntentCategory(raw: unknown): CefrIntentCategory | null {
  if (typeof raw !== 'string') return null
  const text = raw.trim()
  if (!text) return null
  if ((CEFR_INTENT_CATEGORIES as readonly string[]).includes(text)) {
    return text as CefrIntentCategory
  }
  if (/听清|重复|放慢|确认理解|澄清|卡壳|救场|核对|听漏/.test(text)) return '听漏与救场'
  if (/婉拒|拒绝|请求|要求|求助|邀约|约|协商|建议|加塞|改期|调整/.test(text)) return '请求与协商'
  if (/打招呼|寒暄|破冰|介绍|道歉|致谢|感谢|夸|赞美|告别|礼仪/.test(text)) return '社交礼仪'
  if (/思考|缓冲|拖延|收尾|转场|换话题|插话|开场|推进|控场/.test(text)) return '推进与控场'
  if (/赞同|反驳|意见|观点|吐槽|累|压力|安慰|共情|情绪|态度|喜欢|不确定/.test(text)) {
    return '态度与情绪'
  }
  if (/询问|说明|描述|事实|汇报|进度|信息|问答/.test(text)) return '询问与说明'
  return null
}

/**
 * 固定 4 大物理生活域（依据 CEFR 成人 Personal / Public / Occupational 三大生活域细分）：
 * 所有自定义新场景与随手记归类均严格收敛于此 4 根一级主干，杜绝侧栏一级目录发散。
 */
export const LIFE_DOMAIN_CATEGORIES = [
  '日常社交',
  '日常与兴趣',
  '公共出行与消费',
  '职场沟通',
] as const

export type LifeDomainCategory = (typeof LIFE_DOMAIN_CATEGORIES)[number]

export function normalizeLifeDomainCategory(raw: unknown): LifeDomainCategory {
  if (typeof raw === 'string') {
    const s = raw.trim()
    for (const cat of LIFE_DOMAIN_CATEGORIES) {
      if (s === cat) return cat
    }
    if (/职场|工作|办公|会议|项目|同事|面试|汇报|客户|商务/.test(s)) return '职场沟通'
    if (/出行|消费|购物|餐厅|咖啡|点餐|点单|酒店|打车|交通|问路|看病|医院|租房|银行|公共/.test(s)) {
      return '公共出行与消费'
    }
    if (/社交|朋友|寒暄|约饭|约会|恋爱|爱情|感情|婉拒|道歉|家庭|聚会|人际/.test(s)) {
      return '日常社交'
    }
  }
  return '日常与兴趣'
}
