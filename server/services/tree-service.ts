import { randomUUID } from 'node:crypto'
import type {
  ExpressionItem,
  ExpressionStructure,
  GeneratedExpressionDraft,
  MasteryStatus,
  RefactorPlan,
  ScenarioNode,
  TreeStoreData,
  UpdateExpressionInput,
} from '../../shared/types.js'
import {
  DEFAULT_DATA_DIR,
  readTreeData,
  withTreeLock,
  writeTreeData,
} from '../storage/json-store.js'

/**
 * 确定性场景树服务（纯代码操作，不走 Agent）
 * 不变量：
 * 1. 每条表达拥有独立 ID 与唯一物理场景户籍（scenarioNodeId）
 * 2. 重构、移动、改名、切换首选表达绝不丢失原有掌握状态与 ID
 * 3. 所有读—改—写操作均经由 withTreeLock 串行化并锁定单次操作语种，避免并发丢更新与跨语种误写
 */

const EMPTY_STRUCTURE: ExpressionStructure = {
  englishNote: '',
  logicItems: [],
  forwardChunks: [],
}

export async function getTree(dataDir = DEFAULT_DATA_DIR): Promise<TreeStoreData> {
  return readTreeData(dataDir)
}

export async function ensureScenarioPath(
  input: {
    parentName: string
    scenarioName: string
    description?: string
    mapScenarioId?: string | null
  },
  dataDir = DEFAULT_DATA_DIR,
): Promise<{ data: TreeStoreData; scenarioNode: ScenarioNode }> {
  return withTreeLock(dataDir, async (lang) => {
    const data = await readTreeData(dataDir, lang)
    const now = new Date().toISOString()

    let parent = data.nodes.find(
      (n) => n.parentId === null && n.name.trim() === input.parentName.trim(),
    )
    if (!parent) {
      parent = {
        id: `node-${randomUUID().slice(0, 8)}`,
        name: input.parentName.trim(),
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
        (input.mapScenarioId && n.mapScenarioId === input.mapScenarioId) ||
        (n.parentId === parent.id && n.name.trim() === input.scenarioName.trim()),
    )
    if (!child) {
      child = {
        id: `node-${randomUUID().slice(0, 8)}`,
        name: input.scenarioName.trim(),
        parentId: parent.id,
        description: input.description?.trim() ?? '',
        mapScenarioId: input.mapScenarioId ?? null,
        order: data.nodes.filter((n) => n.parentId === parent.id).length,
        createdAt: now,
      }
      data.nodes.push(child)
    }

    const saved = await writeTreeData(data, dataDir, lang)
    return { data: saved, scenarioNode: child }
  })
}

export async function addExpressionsBatch(
  scenarioNodeId: string,
  drafts: GeneratedExpressionDraft[],
  dataDir = DEFAULT_DATA_DIR,
): Promise<{ data: TreeStoreData; added: ExpressionItem[] }> {
  return withTreeLock(dataDir, async (lang) => {
    const data = await readTreeData(dataDir, lang)
    const nodeExists = data.nodes.some((n) => n.id === scenarioNodeId)
    if (!nodeExists) {
      throw new Error('目标场景不存在')
    }

    const now = new Date().toISOString()
    const added: ExpressionItem[] = drafts.map((draft) => ({
      id: `expr-${randomUUID().slice(0, 8)}`,
      scenarioNodeId,
      situation: draft.situation.trim(),
      primaryText: draft.primaryText.trim(),
      variants: draft.variants.map((v) => ({
        id: `var-${randomUUID().slice(0, 6)}`,
        text: v.text.trim(),
        toneHint: v.toneHint.trim(),
      })),
      intent: draft.intent,
      structure: draft.structure,
      mastery: 'learning',
      createdAt: now,
      updatedAt: now,
    }))

    data.expressions.push(...added)
    const saved = await writeTreeData(data, dataDir, lang)
    return { data: saved, added }
  })
}

export async function updateExpressionMastery(
  expressionId: string,
  mastery: MasteryStatus,
  dataDir = DEFAULT_DATA_DIR,
): Promise<TreeStoreData> {
  return withTreeLock(dataDir, async (lang) => {
    const data = await readTreeData(dataDir, lang)
    const item = data.expressions.find((e) => e.id === expressionId)
    if (!item) throw new Error('表达不存在')
    item.mastery = mastery
    item.updatedAt = new Date().toISOString()
    return writeTreeData(data, dataDir, lang)
  })
}

/**
 * 将某条备选说法一键提升为「首选表达（管说）」，原首选自动降级为备选（管听）。
 * 换句后原顺向拆块与逻辑点破已不再匹配新主句，自动重置为空结构以便按需一键重拆。
 */
export async function promoteVariantToPrimary(
  expressionId: string,
  variantId: string,
  dataDir = DEFAULT_DATA_DIR,
): Promise<TreeStoreData> {
  return withTreeLock(dataDir, async (lang) => {
    const data = await readTreeData(dataDir, lang)
    const item = data.expressions.find((e) => e.id === expressionId)
    if (!item) throw new Error('表达不存在')
    const idx = item.variants.findIndex((v) => v.id === variantId)
    if (idx === -1) throw new Error('备选说法不存在')

    const chosen = item.variants[idx]
    const oldPrimaryText = item.primaryText
    item.primaryText = chosen.text
    item.variants.splice(idx, 1, {
      id: chosen.id,
      text: oldPrimaryText,
      toneHint: '',
    })
    item.structure = { ...EMPTY_STRUCTURE, logicItems: [], forwardChunks: [] }
    item.updatedAt = new Date().toISOString()
    return writeTreeData(data, dataDir, lang)
  })
}

export async function deleteExpression(
  expressionId: string,
  dataDir = DEFAULT_DATA_DIR,
): Promise<TreeStoreData> {
  return withTreeLock(dataDir, async (lang) => {
    const data = await readTreeData(dataDir, lang)
    const before = data.expressions.length
    data.expressions = data.expressions.filter((e) => e.id !== expressionId)
    if (data.expressions.length === before) throw new Error('表达不存在')
    return writeTreeData(data, dataDir, lang)
  })
}

export async function renameScenarioNode(
  nodeId: string,
  newName: string,
  dataDir = DEFAULT_DATA_DIR,
): Promise<TreeStoreData> {
  return withTreeLock(dataDir, async (lang) => {
    const data = await readTreeData(dataDir, lang)
    const node = data.nodes.find((n) => n.id === nodeId)
    if (!node) throw new Error('场景不存在')
    node.name = newName.trim()
    return writeTreeData(data, dataDir, lang)
  })
}

/**
 * 确定性落盘经用户确认的树重构方案：
 * 保证所有被移动的表达保留其独立 ID、备选说法与掌握状态。
 */
export async function applyRefactorPlan(
  plan: RefactorPlan,
  dataDir = DEFAULT_DATA_DIR,
): Promise<TreeStoreData> {
  return withTreeLock(dataDir, async (lang) => {
    const data = await readTreeData(dataDir, lang)
    const tempIdMap = new Map<string, string>()
    const now = new Date().toISOString()

    for (const op of plan.operations) {
      if (op.type === 'create_node') {
        const realId = `node-${randomUUID().slice(0, 8)}`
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
        if (node) {
          node.name = op.newName.trim()
        }
      } else if (op.type === 'move_expression') {
        const targetId = tempIdMap.get(op.targetScenarioNodeId) ?? op.targetScenarioNodeId
        const targetExists = data.nodes.some((n) => n.id === targetId)
        const expr = data.expressions.find((e) => e.id === op.expressionId)
        if (expr && targetExists) {
          expr.scenarioNodeId = targetId
          expr.updatedAt = now
        }
      }
    }

    return writeTreeData(data, dataDir, lang)
  })
}

/**
 * 确定性更新单条表达的逻辑拆解结构（用于为历史旧表达一键补全顺向拆块与一句话逻辑）
 */
export async function updateExpressionStructure(
  expressionId: string,
  structure: ExpressionStructure,
  dataDir = DEFAULT_DATA_DIR,
): Promise<TreeStoreData> {
  return withTreeLock(dataDir, async (lang) => {
    const data = await readTreeData(dataDir, lang)
    const target = data.expressions.find((e) => e.id === expressionId)
    if (!target) {
      throw new Error('未找到对应的表达记录')
    }
    target.structure = structure
    target.updatedAt = new Date().toISOString()
    return writeTreeData(data, dataDir, lang)
  })
}

/**
 * 确定性编辑单条表达内容（保留原 ID 与掌握状态；若首选整句变更则清空旧拆块避免文不对句）
 */
export async function updateExpressionContent(
  expressionId: string,
  input: UpdateExpressionInput,
  dataDir = DEFAULT_DATA_DIR,
): Promise<TreeStoreData> {
  return withTreeLock(dataDir, async (lang) => {
    const data = await readTreeData(dataDir, lang)
    const target = data.expressions.find((e) => e.id === expressionId)
    if (!target) throw new Error('表达不存在')

    const nextPrimary = input.primaryText.trim()
    if (nextPrimary !== target.primaryText) {
      target.structure = { ...EMPTY_STRUCTURE, logicItems: [], forwardChunks: [] }
    }
    target.situation = input.situation.trim()
    target.primaryText = nextPrimary
    if (input.variants !== undefined) {
      target.variants = input.variants
        .map((v) => ({
          id: v.id || `var-${randomUUID().slice(0, 6)}`,
          text: v.text.trim(),
          toneHint: v.toneHint.trim(),
        }))
        .filter((v) => v.text.length > 0)
    }
    target.updatedAt = new Date().toISOString()
    return writeTreeData(data, dataDir, lang)
  })
}

/**
 * 确定性删除场景节点及其子树下所有节点与表达
 */
export async function deleteScenarioNode(
  nodeId: string,
  dataDir = DEFAULT_DATA_DIR,
): Promise<TreeStoreData> {
  return withTreeLock(dataDir, async (lang) => {
    const data = await readTreeData(dataDir, lang)
    const exists = data.nodes.some((n) => n.id === nodeId)
    if (!exists) throw new Error('场景不存在')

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
    return writeTreeData(data, dataDir, lang)
  })
}
