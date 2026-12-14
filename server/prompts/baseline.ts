/**
 * 全站提示词去 AI 味与真人口语底线（唯一事实源）
 *
 * 背景：此前推荐理由、表达生成、纯语音对练与复盘总结各自手写提示词，导致中文冒出产品经理汇报腔/鸡汤腔，
 * 英文冒出传统教科书腔与客服腔。
 * 设计意图：
 * 1. 参考 ../my-agent/electron/main/prompts/composition.ts 的 LIVING_VOICE_BASELINE_PROMPT 模式，
 *    抽出中文大白话底线（CHINESE_PLAIN_BASELINE）与英文真人口语底线（ENGLISH_SPOKEN_BASELINE）；
 * 2. 英文底线依据 Carter & McCarthy（CANCODE 真实口语语料库《Spoken Grammar》）三大口语特征：
 *    情境省略（Ellipsis）、自然缩写与高频小词、话语标记与柔和模糊词（Discourse Markers & Vague Softeners）；
 * 3. 纯结构整理类任务（如 suggestRefactorPlan）跳过本底线，仅发声与说明类任务注入。
 */

export const CHINESE_PLAIN_BASELINE = [
  '## 中文去 AI 味底线',
  '- 说具体生活画面或事实，说完就停；禁止空洞鼓励、鸡汤拔高和结尾强行升华（如“你表现得很棒”“继续加油”“未来可期”）。',
  '- 禁用 AI 报告腔与产品黑话：不写“升级 / 缺口 / 闭环 / 赋能 / 连贯性 / 刚需 / 值得注意的是 / 总而言之”。',
  '- 打破对称排比：禁用“不仅……而且……”“不是……而是……”、三段式逗号堆叠和连续感叹号。',
  '- 像熟人顺口提醒一句，简短、直白、不复读已知信息凑字数。',
].join('\n')

export const ENGLISH_SPOKEN_BASELINE = [
  '## Authentic Spoken English Baseline (CANCODE / Spoken Grammar)',
  '- Use real everyday conversational English, NEVER textbook or written-formal phrasing (avoid "I beg your pardon?", "Thank you for clarifying.", "utilize", "inquire", "How do you do?").',
  '- Prefer natural contractions ("I\'m", "don\'t", "couldn\'t"), high-frequency core verbs + particles ("catch up", "figure out", "check on"), and situational ellipsis where natural ("Sounds good.", "Got a sec?", "Want some?").',
  '- Use natural discourse markers and vague softeners where helpful ("Well,", "Actually,", "Anyway,", "a bit", "kind of", "or something") so sentences flow like real speech.',
  '- Zero tutor/customer-service tone: never over-praise ("That\'s wonderful!", "Great job!", "I\'d be happy to help!"), never parrot back what the speaker just said.',
].join('\n')
