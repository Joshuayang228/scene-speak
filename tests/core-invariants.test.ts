import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  ALL_LOGIC_TAGS,
  AppSettingsSchema,
  normalizeIntentCategory,
  normalizeLifeDomainCategory,
  type GeneratedExpressionDraft,
} from '../shared/types.js'
import { normalizeLogicTag } from '../server/agents/gardener-agent.js'
import {
  detectProviderFromBaseUrl,
  resolveAuxLLMConfig,
  resolvePrimaryLLMConfig,
  resolveSTTConfig,
  resolveTTSConfig,
} from '../server/llm/config-factory.js'
import { projectIntentGroups, projectLogicGroups } from '../server/services/projection-service.js'
import { listUnlitScenarios } from '../server/services/recommendation-service.js'
import {
  addExpressionsBatch,
  applyRefactorPlan,
  deleteScenarioNode,
  ensureScenarioPath,
  promoteVariantToPrimary,
  updateExpressionContent,
  updateExpressionMastery,
} from '../server/services/tree-service.js'
import { buildTtsCacheKey, patchStreamingWavHeader } from '../server/services/tts-service.js'
import {
  readScenarioMap,
  readTreeData,
  resolveSafeDataPath,
  writeRawSettings,
} from '../server/storage/json-store.js'

const sampleDraftWithIntent: GeneratedExpressionDraft = {
  situation: '今晚抽不开身，礼貌拒绝约饭',
  primaryText: "I'd love to, but I'm a bit tied up tonight.",
  variants: [{ text: "Sorry, I can't make it tonight.", toneHint: '更随口，适合铁哥们' }],
  intent: {
    category: '婉拒',
    trigger: '想礼貌拒绝，同时说明自己确实抽不开身',
  },
  structure: {
    englishNote: 'tied up = very busy right now, cannot step away.',
    logicItems: [
      { polarity: 'diff', tag: '说状态，不说动作', abstractLogic: '说状态，不说动作' },
      { polarity: 'diff', tag: '先特写，再拉远', abstractLogic: '先特写，再拉远' },
    ],
    forwardChunks: [
      { chunk: "I'd love to", role: '先表态缓冲' },
      { chunk: "but I'm a bit tied up", role: '用被绑住的状态代替中文“有事”' },
      { chunk: 'tonight', role: '时间放最后' },
    ],
    socialTip: '先说 I’d love to 垫一句，对朋友同事都很自然。',
  },
}

const sampleDraftTransactional: GeneratedExpressionDraft = {
  situation: '点一杯冰美式',
  primaryText: 'I really like this iced Americano.',
  variants: [],
  intent: null,
  structure: {
    englishNote: 'Simple direct statement.',
    logicItems: [{ polarity: 'same', tag: '中英一致', abstractLogic: '谁 + 动作 + 对象' }],
    forwardChunks: [
      { chunk: 'I', role: '谁' },
      { chunk: 'really like', role: '动作' },
      { chunk: 'this iced Americano', role: '对象' },
    ],
  },
}

describe('核心领域不变量与安全门禁', () => {
  let tmpDir: string

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'eng-growth-test-'))
  })

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true })
  })

  it('路径防穿越检查拒绝越界路径', () => {
    expect(() => resolveSafeDataPath(tmpDir, '..', 'secret.txt')).toThrow('非法文件路径访问')
    const valid = resolveSafeDataPath(tmpDir, 'audio', 'abc.mp3')
    expect(valid.startsWith(tmpDir)).toBe(true)
  })

  it('场景树 CRUD、切换首选与重构落盘保留表达 ID 与掌握状态', async () => {
    const { scenarioNode } = await ensureScenarioPath(
      {
        parentName: '社交与约人',
        scenarioName: '约饭',
        mapScenarioId: 'sc-ask-hangout',
      },
      tmpDir,
    )

    const { added } = await addExpressionsBatch(
      scenarioNode.id,
      [sampleDraftWithIntent, sampleDraftTransactional],
      tmpDir,
    )
    expect(added).toHaveLength(2)
    const firstId = added[0].id
    const firstVariantId = added[0].variants[0].id

    const afterMaster = await updateExpressionMastery(firstId, 'mastered', tmpDir)
    expect(afterMaster.expressions.find((e) => e.id === firstId)?.mastery).toBe('mastered')

    const afterPromote = await promoteVariantToPrimary(firstId, firstVariantId, tmpDir)
    const promoted = afterPromote.expressions.find((e) => e.id === firstId)!
    expect(promoted.primaryText).toBe("Sorry, I can't make it tonight.")
    expect(promoted.variants[0].text).toBe("I'd love to, but I'm a bit tied up tonight.")
    expect(promoted.mastery).toBe('mastered')

    const parentId = afterPromote.nodes.find((n) => n.parentId === null)!.id
    const afterRefactor = await applyRefactorPlan(
      {
        summary: '拆分婉拒子场景',
        operations: [
          {
            type: 'create_node',
            tempId: 'tmp-decline',
            name: '婉拒邀约',
            parentId,
            description: '',
          },
          {
            type: 'move_expression',
            expressionId: firstId,
            targetScenarioNodeId: 'tmp-decline',
          },
        ],
      },
      tmpDir,
    )

    const newNode = afterRefactor.nodes.find((n) => n.name === '婉拒邀约')!
    const movedExpr = afterRefactor.expressions.find((e) => e.id === firstId)!
    expect(movedExpr.scenarioNodeId).toBe(newNode.id)
    expect(movedExpr.mastery).toBe('mastered')
  })

  it('双视角投影：纯事务表达不污染意图视图，5+1 逻辑标签完整闭环', async () => {
    const { scenarioNode } = await ensureScenarioPath(
      { parentName: '吃喝', scenarioName: '点咖啡' },
      tmpDir,
    )
    const { data } = await addExpressionsBatch(
      scenarioNode.id,
      [sampleDraftWithIntent, sampleDraftTransactional],
      tmpDir,
    )

    const intents = projectIntentGroups(data)
    expect(intents).toHaveLength(1)
    expect(intents[0].category).toBe('婉拒')
    expect(intents[0].totalCount).toBe(1)

    const logicGroups = projectLogicGroups(data)
    expect(logicGroups).toHaveLength(ALL_LOGIC_TAGS.length)
    expect(logicGroups.find((g) => g.tag === '说状态，不说动作')?.totalCount).toBe(1)
    expect(logicGroups.find((g) => g.tag === '先特写，再拉远')?.totalCount).toBe(1)
    expect(logicGroups.find((g) => g.tag === '中英一致')?.totalCount).toBe(1)
  })

  it('内置场景地图契约有效且推荐列表严格排除已点亮场景', async () => {
    const map = await readScenarioMap()
    expect(map.categories).toHaveLength(4)
    const total = map.categories.reduce((acc, c) => acc + c.scenarios.length, 0)
    expect(total).toBeGreaterThanOrEqual(20)

    const firstCategory = map.categories[0]
    const firstScenario = firstCategory.scenarios[0]
    const { data } = await ensureScenarioPath(
      {
        parentName: firstCategory.name,
        scenarioName: firstScenario.name,
        mapScenarioId: firstScenario.id,
      },
      tmpDir,
    )
    const unlit = listUnlitScenarios(map, data)
    expect(unlit.some((s) => s.id === firstScenario.id)).toBe(false)
    expect(unlit).toHaveLength(total - 1)
  })

  it('唯一配置工厂自动检测 Provider、辅助模型自动关 thinking、TTS/STT 默认继承主配置', () => {
    expect(detectProviderFromBaseUrl('https://api.anthropic.com/v1')).toBe('anthropic')
    expect(detectProviderFromBaseUrl('https://generativelanguage.googleapis.com/v1beta')).toBe(
      'gemini',
    )
    expect(detectProviderFromBaseUrl('https://api.deepseek.com/v1')).toBe('openai')

    const settings = AppSettingsSchema.parse({
      llm: {
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: 'sk-test-main',
        model: 'deepseek-chat',
      },
      auxLlm: {},
      tts: {},
      stt: {},
    })

    const primary = resolvePrimaryLLMConfig(settings, {})
    const aux = resolveAuxLLMConfig(settings, {})
    const tts = resolveTTSConfig(settings, {})
    const stt = resolveSTTConfig(settings, {})

    expect(primary.disableThinking).toBe(true)
    expect(aux.disableThinking).toBe(true)
    expect(tts.apiKey).toBe('sk-test-main')
    expect(stt.apiKey).toBe('sk-test-main')
  })

  it('TTS 缓存键具有确定性且区分音色与格式', () => {
    const k1 = buildTtsCacheKey({
      text: 'Hello world',
      model: 'deepseek-tts',
      voice: 'stella',
      format: 'wav',
    })
    const k2 = buildTtsCacheKey({
      text: ' Hello world ',
      model: 'deepseek-tts',
      voice: 'stella',
      format: 'wav',
    })
    const k3 = buildTtsCacheKey({
      text: 'Hello world',
      model: 'deepseek-tts',
      voice: 'tide',
      format: 'wav',
    })
    expect(k1).toBe(k2)
    expect(k1).not.toBe(k3)
  })

  it('逻辑标签与 CEFR 意图归一化容错：严格收敛至固定枚举', () => {
    expect(normalizeLogicTag('先特写再拉远', 'diff')).toBe('先特写，再拉远')
    expect(normalizeLogicTag('说状态不说动作', 'diff')).toBe('说状态，不说动作')
    expect(normalizeLogicTag('退一步表委婉', 'diff')).toBe('退一步表客气')
    expect(normalizeLogicTag('被动视角', 'diff')).toBe('被动看结果')
    expect(normalizeLogicTag('中英逻辑一致', 'same')).toBe('中英一致')

    expect(normalizeIntentCategory('请求重复')).toBe('听漏与救场')
    expect(normalizeIntentCategory('婉拒邀约')).toBe('请求与协商')
    expect(normalizeIntentCategory('争取思考时间')).toBe('推进与控场')
    expect(normalizeIntentCategory('打招呼寒暄')).toBe('社交礼仪')
    expect(normalizeIntentCategory('表达观点')).toBe('态度与情绪')
    expect(normalizeIntentCategory('汇报进度')).toBe('询问与说明')
    expect(normalizeIntentCategory('')).toBeNull()

    expect(normalizeLifeDomainCategory('情感生活')).toBe('日常与兴趣')
    expect(normalizeLifeDomainCategory('恋爱约会')).toBe('日常社交')
    expect(normalizeLifeDomainCategory('看病买药')).toBe('公共出行与消费')
    expect(normalizeLifeDomainCategory('商务汇报')).toBe('职场沟通')
  })

  it('流式 WAV 头部 0xFFFFFFFF 占位长度自动修正为实际字节长度', () => {
    const buf = Buffer.alloc(100)
    buf.write('RIFF', 0, 'ascii')
    buf.writeUInt32LE(0xffffffff, 4)
    buf.write('WAVE', 8, 'ascii')
    buf.write('fmt ', 12, 'ascii')
    buf.writeUInt32LE(16, 16)
    buf.write('data', 36, 'ascii')
    buf.writeUInt32LE(0xffffffff, 40)

    const fixed = patchStreamingWavHeader(buf)
    expect(fixed.readUInt32LE(4)).toBe(92)
    expect(fixed.readUInt32LE(40)).toBe(56)
  })

  it('表达编辑保留原 ID 与掌握状态；场景删除级联清理子树节点与表达', async () => {
    const { scenarioNode } = await ensureScenarioPath(
      { parentName: '日常社交', scenarioName: '测试场景' },
      tmpDir,
    )
    const draft: GeneratedExpressionDraft = {
      situation: '点拿铁',
      primaryText: 'Could I get a latte?',
      variants: [{ text: 'One latte, please.', toneHint: '更简短' }],
      intent: null,
      structure: { englishNote: '', logicItems: [], forwardChunks: [] },
    }
    const { added } = await addExpressionsBatch(scenarioNode.id, [draft], tmpDir)
    const exprId = added[0].id
    await updateExpressionMastery(exprId, 'mastered', tmpDir)

    const updated = await updateExpressionContent(
      exprId,
      {
        situation: '修改后情境',
        primaryText: 'Could I get a flat white?',
        variants: [{ text: 'One flat white, please.', toneHint: '更简短' }],
      },
      tmpDir,
    )
    const afterEdit = updated.expressions.find((e) => e.id === exprId)!
    expect(afterEdit.situation).toBe('修改后情境')
    expect(afterEdit.primaryText).toBe('Could I get a flat white?')
    expect(afterEdit.mastery).toBe('mastered')
    expect(afterEdit.variants).toHaveLength(1)

    const parentNode = updated.nodes.find((n) => n.parentId === null)!
    const afterDelete = await deleteScenarioNode(parentNode.id, tmpDir)
    expect(afterDelete.nodes).toHaveLength(0)
    expect(afterDelete.expressions).toHaveLength(0)
  })

  it('多语言按语种独立分库：切换语种读写完全隔离且英语兼容 tree.json', async () => {
    const enNode = await ensureScenarioPath(
      { parentName: '日常社交', scenarioName: '英语寒暄' },
      tmpDir,
    )
    expect(enNode.data.nodes.some((n) => n.name === '英语寒暄')).toBe(true)

    const jaSettings = AppSettingsSchema.parse({
      llm: {},
      auxLlm: {},
      tts: {},
      stt: {},
      targetLanguage: 'ja',
    })
    await writeRawSettings(jaSettings, tmpDir)

    const jaEmpty = await readTreeData(tmpDir)
    expect(jaEmpty.nodes).toHaveLength(0)

    await ensureScenarioPath({ parentName: '日常社交', scenarioName: '日语点餐' }, tmpDir)
    const jaAfter = await readTreeData(tmpDir, 'ja')
    const enAfter = await readTreeData(tmpDir, 'en')
    expect(jaAfter.nodes.some((n) => n.name === '日语点餐')).toBe(true)
    expect(jaAfter.nodes.some((n) => n.name === '英语寒暄')).toBe(false)
    expect(enAfter.nodes.some((n) => n.name === '英语寒暄')).toBe(true)
    expect(enAfter.nodes.some((n) => n.name === '日语点餐')).toBe(false)
  })

  it('并发写串行互斥锁不丢失更新，且切换首选后自动清空失效的旧逻辑拆块', async () => {
    const { scenarioNode } = await ensureScenarioPath(
      { parentName: '职场沟通', scenarioName: '并发测试' },
      tmpDir,
    )
    const drafts: GeneratedExpressionDraft[] = [1, 2, 3, 4].map((i) => ({
      situation: `情境${i}`,
      primaryText: `Primary sentence ${i}.`,
      variants: [{ text: `Variant sentence ${i}.`, toneHint: '更随口' }],
      intent: null,
      structure: {
        englishNote: '',
        logicItems: [{ polarity: 'diff', tag: '退一步表客气', abstractLogic: '退一步表客气' }],
        logicTip: '旧主句的拆解说明',
        forwardChunks: [{ chunk: `Primary sentence ${i}.`, role: '主句' }],
      },
    }))
    const { added } = await addExpressionsBatch(scenarioNode.id, drafts, tmpDir)

    await Promise.all(added.map((e) => updateExpressionMastery(e.id, 'mastered', tmpDir)))
    const afterConcurrent = await readTreeData(tmpDir, 'en')
    expect(afterConcurrent.expressions.every((e) => e.mastery === 'mastered')).toBe(true)

    const target = afterConcurrent.expressions[0]
    const afterPromote = await promoteVariantToPrimary(target.id, target.variants[0].id, tmpDir)
    const promoted = afterPromote.expressions.find((e) => e.id === target.id)!
    expect(promoted.primaryText).toBe('Variant sentence 1.')
    expect(promoted.mastery).toBe('mastered')
    expect(promoted.structure.forwardChunks).toHaveLength(0)
    expect(promoted.structure.logicItems).toHaveLength(0)
    expect(promoted.structure.logicTip).toBeUndefined()
  })
})
