import express, { type Request, type Response } from 'express'
import multer from 'multer'
import { z } from 'zod'
import {
  AppSettingsSchema,
  CoachMessageSchema,
  GeneratedExpressionDraftSchema,
  MasteryStatusSchema,
  RefactorPlanSchema,
  TreeStoreDataSchema,
  UpdateExpressionInputSchema,
} from '../../shared/types.js'
import { generateCoachReply, summarizeCoachSession } from '../agents/coach-agent.js'
import {
  askExpressionQuestion,
  captureThought,
  explainExpressionStructure,
  generateScenarioExpressions,
  suggestRefactorPlan,
} from '../agents/gardener-agent.js'
import { listProviderModels, testProviderConnection } from '../llm/client.js'
import { maskSecret, resolvePrimaryLLMConfig } from '../llm/config-factory.js'
import { projectIntentGroups, projectLogicGroups } from '../services/projection-service.js'
import { recommendNextScenario } from '../services/recommendation-service.js'
import { transcribeAudio } from '../services/stt-service.js'
import {
  addExpressionsBatch,
  applyRefactorPlan,
  deleteExpression,
  deleteScenarioNode,
  ensureScenarioPath,
  getTree,
  promoteVariantToPrimary,
  renameScenarioNode,
  updateExpressionContent,
  updateExpressionMastery,
  updateExpressionStructure,
} from '../services/tree-service.js'
import { readUsage, summarizeUsage } from '../services/usage-ledger.js'
import { synthesizeSpeech } from '../services/tts-service.js'
import {
  DEFAULT_DATA_DIR,
  readRawSettings,
  readScenarioMap,
  writeRawSettings,
  writeTreeData,
} from '../storage/json-store.js'

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 }, // 15MB 上限
})

function sendFriendlyError(res: Response, err: unknown, fallbackStatus = 400): void {
  if (err instanceof z.ZodError) {
    res.status(400).json({ error: '请求参数格式不正确', details: err.issues[0]?.message })
    return
  }
  const message = err instanceof Error ? err.message : '服务处理失败，请稍后重试'
  const safeMessage = message.replace(/[A-Za-z]:\\[^\s]+/g, '[本地路径]')
  res.status(fallbackStatus).json({ error: safeMessage })
}

export function createApiRouter(dataDir: string = DEFAULT_DATA_DIR): express.Router {
  const router = express.Router()

  router.get('/usage/records', async (_req: Request, res: Response) => {
    try {
      res.set('Cache-Control', 'no-store').json(await readUsage(dataDir))
    } catch {
      res.status(500).json({ error: '用量读取失败，请检查本地账本' })
    }
  })

  router.get('/usage/summary', async (_req: Request, res: Response) => {
    try { res.json(await summarizeUsage(dataDir)) } catch (err) { sendFriendlyError(res, err, 500) }
  })

  // ===== 树与双视角投影（纯确定性） =====
  router.get('/tree', async (_req: Request, res: Response) => {
    try {
      const tree = await getTree(dataDir)
      res.json({
        tree,
        intents: projectIntentGroups(tree),
        logicGroups: projectLogicGroups(tree),
      })
    } catch (err) {
      sendFriendlyError(res, err, 500)
    }
  })

  router.put('/tree/import', async (req: Request, res: Response) => {
    try {
      const incoming = TreeStoreDataSchema.parse(req.body)
      const saved = await writeTreeData(incoming, dataDir)
      res.json({
        tree: saved,
        intents: projectIntentGroups(saved),
        logicGroups: projectLogicGroups(saved),
      })
    } catch (err) {
      sendFriendlyError(res, err, 400)
    }
  })

  router.get('/scenario-map', async (_req: Request, res: Response) => {
    try {
      const map = await readScenarioMap(dataDir)
      res.json(map)
    } catch (err) {
      sendFriendlyError(res, err, 500)
    }
  })

  router.post('/tree/expressions/batch', async (req: Request, res: Response) => {
    try {
      const schema = z.object({
        parentName: z.string().min(1),
        scenarioName: z.string().min(1),
        description: z.string().optional(),
        mapScenarioId: z.string().nullable().optional(),
        existingScenarioNodeId: z.string().nullable().optional(),
        drafts: z.array(GeneratedExpressionDraftSchema).min(1),
      })
      const body = schema.parse(req.body)

      let targetNodeId = body.existingScenarioNodeId ?? null
      if (!targetNodeId) {
        const ensured = await ensureScenarioPath(
          {
            parentName: body.parentName,
            scenarioName: body.scenarioName,
            description: body.description,
            mapScenarioId: body.mapScenarioId ?? null,
          },
          dataDir,
        )
        targetNodeId = ensured.scenarioNode.id
      }

      const result = await addExpressionsBatch(targetNodeId, body.drafts, dataDir)
      res.json({
        tree: result.data,
        added: result.added,
        intents: projectIntentGroups(result.data),
        logicGroups: projectLogicGroups(result.data),
      })
    } catch (err) {
      sendFriendlyError(res, err)
    }
  })

  router.patch('/tree/expressions/:id/mastery', async (req: Request, res: Response) => {
    try {
      const { mastery } = z.object({ mastery: MasteryStatusSchema }).parse(req.body)
      const tree = await updateExpressionMastery(String(req.params.id), mastery, dataDir)
      res.json({
        tree,
        intents: projectIntentGroups(tree),
        logicGroups: projectLogicGroups(tree),
      })
    } catch (err) {
      sendFriendlyError(res, err)
    }
  })

  router.post('/tree/expressions/:id/promote-variant', async (req: Request, res: Response) => {
    try {
      const { variantId } = z.object({ variantId: z.string().min(1) }).parse(req.body)
      const tree = await promoteVariantToPrimary(String(req.params.id), variantId, dataDir)
      res.json({
        tree,
        intents: projectIntentGroups(tree),
        logicGroups: projectLogicGroups(tree),
      })
    } catch (err) {
      sendFriendlyError(res, err)
    }
  })

  router.post('/tree/expressions/:id/explain', async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id)
      const current = await getTree(dataDir)
      const target = current.expressions.find((e) => e.id === id)
      if (!target) {
        res.status(404).json({ error: '未找到对应的表达记录' })
        return
      }
      const structure = await explainExpressionStructure(
        { primaryText: target.primaryText, situation: target.situation },
        dataDir,
      )
      const tree = await updateExpressionStructure(id, structure, dataDir)
      res.json({
        tree,
        intents: projectIntentGroups(tree),
        logicGroups: projectLogicGroups(tree),
      })
    } catch (err) {
      sendFriendlyError(res, err)
    }
  })

  router.patch('/tree/expressions/:id', async (req: Request, res: Response) => {
    try {
      const input = UpdateExpressionInputSchema.parse(req.body)
      const tree = await updateExpressionContent(String(req.params.id), input, dataDir)
      res.json({
        tree,
        intents: projectIntentGroups(tree),
        logicGroups: projectLogicGroups(tree),
      })
    } catch (err) {
      sendFriendlyError(res, err)
    }
  })

  router.delete('/tree/expressions/:id', async (req: Request, res: Response) => {
    try {
      const tree = await deleteExpression(String(req.params.id), dataDir)
      res.json({
        tree,
        intents: projectIntentGroups(tree),
        logicGroups: projectLogicGroups(tree),
      })
    } catch (err) {
      sendFriendlyError(res, err)
    }
  })

  router.delete('/tree/nodes/:id', async (req: Request, res: Response) => {
    try {
      const tree = await deleteScenarioNode(String(req.params.id), dataDir)
      res.json({
        tree,
        intents: projectIntentGroups(tree),
        logicGroups: projectLogicGroups(tree),
      })
    } catch (err) {
      sendFriendlyError(res, err)
    }
  })

  router.patch('/tree/nodes/:id', async (req: Request, res: Response) => {
    try {
      const { name } = z.object({ name: z.string().min(1) }).parse(req.body)
      const tree = await renameScenarioNode(String(req.params.id), name, dataDir)
      res.json({
        tree,
        intents: projectIntentGroups(tree),
        logicGroups: projectLogicGroups(tree),
      })
    } catch (err) {
      sendFriendlyError(res, err)
    }
  })

  router.post('/tree/refactor/apply', async (req: Request, res: Response) => {
    try {
      const plan = RefactorPlanSchema.parse(req.body)
      const tree = await applyRefactorPlan(plan, dataDir)
      res.json({
        tree,
        intents: projectIntentGroups(tree),
        logicGroups: projectLogicGroups(tree),
      })
    } catch (err) {
      sendFriendlyError(res, err)
    }
  })

  // ===== 新场景轻量推荐 API（只推新场景，不推复习） =====
  router.get('/recommendation', async (req: Request, res: Response) => {
    try {
      const excludeParam = typeof req.query.exclude === 'string' ? req.query.exclude : ''
      const excludeIds = excludeParam
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
      const rec = await recommendNextScenario({ excludeIds }, dataDir)
      res.json({ recommendation: rec })
    } catch (err) {
      sendFriendlyError(res, err, 500)
    }
  })

  // ===== 园丁 Agent（内容生成 / 随时捕捉 / 重构预览） =====
  router.post('/gardener/generate-scenario', async (req: Request, res: Response) => {
    try {
      const body = z
        .object({
          categoryName: z.string().min(1),
          scenarioName: z.string().min(1),
          description: z.string().min(1),
        })
        .parse(req.body)
      const { drafts, suggestedCategoryName } = await generateScenarioExpressions(body, dataDir)
      res.json({ drafts, ...(suggestedCategoryName ? { suggestedCategoryName } : {}) })
    } catch (err) {
      sendFriendlyError(res, err, 500)
    }
  })

  router.post('/gardener/capture', async (req: Request, res: Response) => {
    try {
      const { userInput } = z.object({ userInput: z.string().min(1) }).parse(req.body)
      const tree = await getTree(dataDir)
      const suggestion = await captureThought({ userInput, tree }, dataDir)
      res.json({ suggestion })
    } catch (err) {
      sendFriendlyError(res, err, 500)
    }
  })

  router.post('/gardener/ask-expression', async (req: Request, res: Response) => {
    try {
      const body = z
        .object({
          situation: z.string().min(1),
          primaryText: z.string().min(1),
          variants: z.array(z.string()).optional(),
          question: z.string().min(1),
        })
        .parse(req.body)
      const answer = await askExpressionQuestion(body, dataDir)
      res.json({ answer })
    } catch (err) {
      sendFriendlyError(res, err, 500)
    }
  })

  router.post('/gardener/refactor-preview', async (req: Request, res: Response) => {
    try {
      const body = z
        .object({
          nodeId: z.string().min(1),
          instruction: z.string().optional(),
        })
        .parse(req.body)
      const tree = await getTree(dataDir)
      const plan = await suggestRefactorPlan({ ...body, tree }, dataDir)
      res.json({ plan })
    } catch (err) {
      sendFriendlyError(res, err, 500)
    }
  })

  // ===== 陪练 Agent（纯语音情景对练，无写树权限） =====
  router.post('/coach/reply', async (req: Request, res: Response) => {
    try {
      const body = z
        .object({
          scopeLabel: z.string().min(1),
          expressionIds: z.array(z.string()).default([]),
          history: z.array(CoachMessageSchema).default([]),
          userUtterance: z.string().optional(),
          crossScenario: z.boolean().optional(),
        })
        .parse(req.body)

      const tree = await getTree(dataDir)
      const idSet = new Set(body.expressionIds)
      const expressions = tree.expressions.filter((e) => idSet.has(e.id))
      const result = await generateCoachReply(
        {
          scopeLabel: body.scopeLabel,
          expressions,
          history: body.history,
          userUtterance: body.userUtterance,
          crossScenario: body.crossScenario,
        },
        dataDir,
      )
      res.json(result)
    } catch (err) {
      sendFriendlyError(res, err, 500)
    }
  })

  router.post('/coach/summarize', async (req: Request, res: Response) => {
    try {
      const body = z
        .object({
          scopeLabel: z.string().min(1),
          history: z.array(CoachMessageSchema).min(1),
          expressionIds: z.array(z.string()).optional(),
        })
        .parse(req.body)
      const expressions =
        body.expressionIds && body.expressionIds.length > 0
          ? (await getTree(dataDir)).expressions.filter((e) => body.expressionIds!.includes(e.id))
          : undefined
      const summary = await summarizeCoachSession({ ...body, expressions }, dataDir)
      res.json(summary)
    } catch (err) {
      sendFriendlyError(res, err, 500)
    }
  })

  // ===== 确定性音频 API（TTS 配音缓存 + STT 语音转写） =====
  router.post('/tts', async (req: Request, res: Response) => {
    try {
      const body = z
        .object({
          text: z.string().min(1),
        })
        .parse(req.body)
      const result = await synthesizeSpeech(body, dataDir)
      res.json(result)
    } catch (err) {
      sendFriendlyError(res, err, 500)
    }
  })

  router.post('/stt', upload.single('audio'), async (req: Request, res: Response) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: '缺少音频文件' })
        return
      }
      const result = await transcribeAudio(
        {
          buffer: req.file.buffer,
          mimeType: req.file.mimetype,
          fileName: req.file.originalname,
        },
        dataDir,
      )
      res.json(result)
    } catch (err) {
      sendFriendlyError(res, err, 500)
    }
  })

  // ===== 本地设置读取与保存（回传脱敏，保存时保留未改动密钥） =====
  router.get('/settings', async (_req: Request, res: Response) => {
    try {
      const raw = await readRawSettings(dataDir)
      res.json({
        settings: {
          ...raw,
          llm: { ...raw.llm, apiKey: maskSecret(raw.llm.apiKey) },
          auxLlm: { ...raw.auxLlm, apiKey: maskSecret(raw.auxLlm.apiKey) },
          tts: { ...raw.tts, apiKey: maskSecret(raw.tts.apiKey) },
          stt: { ...raw.stt, apiKey: maskSecret(raw.stt.apiKey) },
        },
        hasKeys: {
          llm: Boolean(raw.llm.apiKey || process.env.LLM_API_KEY),
          auxLlm: Boolean(raw.auxLlm.apiKey || process.env.AUX_LLM_API_KEY),
          tts: Boolean(raw.tts.apiKey || process.env.TTS_API_KEY),
          stt: Boolean(raw.stt.apiKey || process.env.STT_API_KEY),
        },
      })
    } catch (err) {
      sendFriendlyError(res, err, 500)
    }
  })

  router.put('/settings', async (req: Request, res: Response) => {
    try {
      const incoming = AppSettingsSchema.parse(req.body)
      const current = await readRawSettings(dataDir)
      const keepIfMasked = (nextVal: string, prevVal: string): string =>
        nextVal.includes('••••') ? prevVal : nextVal.trim()

      const merged = AppSettingsSchema.parse({
        ...incoming,
        llm: { ...incoming.llm, apiKey: keepIfMasked(incoming.llm.apiKey, current.llm.apiKey) },
        auxLlm: {
          ...incoming.auxLlm,
          apiKey: keepIfMasked(incoming.auxLlm.apiKey, current.auxLlm.apiKey),
        },
        tts: { ...incoming.tts, apiKey: keepIfMasked(incoming.tts.apiKey, current.tts.apiKey) },
        stt: { ...incoming.stt, apiKey: keepIfMasked(incoming.stt.apiKey, current.stt.apiKey) },
      })

      await writeRawSettings(merged, dataDir)
      res.json({ ok: true })
    } catch (err) {
      sendFriendlyError(res, err)
    }
  })

  // 模型连接连通性烟测（直接用提交的草稿参数测试，不覆盖已保存配置）
  router.post('/settings/test-llm', async (req: Request, res: Response) => {
    try {
      const incoming = AppSettingsSchema.parse(req.body)
      const current = await readRawSettings(dataDir)
      const resolvedKey = incoming.llm.apiKey.includes('••••')
        ? current.llm.apiKey
        : incoming.llm.apiKey.trim()
      const testSettings = AppSettingsSchema.parse({
        ...incoming,
        llm: { ...incoming.llm, apiKey: resolvedKey },
      })
      const config = resolvePrimaryLLMConfig(testSettings)
      const result = await testProviderConnection({ ...config, disableThinking: true, timeoutMs: 15_000 })
      res.json({ ok: true, latencyMs: result.latencyMs, model: result.model })
    } catch (err) {
      sendFriendlyError(res, err, 400)
    }
  })

  // 拉取当前模型服务商可用模型列表（直接用草稿参数查询，不覆盖已保存配置）
  router.post('/settings/models', async (req: Request, res: Response) => {
    try {
      const incoming = AppSettingsSchema.parse(req.body)
      const current = await readRawSettings(dataDir)
      const resolvedKey = incoming.llm.apiKey.includes('••••')
        ? current.llm.apiKey
        : incoming.llm.apiKey.trim()
      const probeSettings = AppSettingsSchema.parse({
        ...incoming,
        llm: { ...incoming.llm, apiKey: resolvedKey },
      })
      const config = resolvePrimaryLLMConfig(probeSettings)
      const models = await listProviderModels(config)
      res.json({ models })
    } catch (err) {
      sendFriendlyError(res, err, 400)
    }
  })

  return router
}
