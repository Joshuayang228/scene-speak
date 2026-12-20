import { z } from 'zod'
import { hasLLMAuthentication } from 'mrcap-llm'
import type { MapMicroScenario, RecommendationResult, ScenarioMap, TreeStoreData } from '../../shared/types.js'
import { chatCompleteJson } from '../llm/client.js'
import { loadAuxLLMConfig } from '../llm/config-factory.js'
import { CHINESE_PLAIN_BASELINE } from '../prompts/baseline.js'
import { DEFAULT_DATA_DIR, readScenarioMap, readTreeData } from '../storage/json-store.js'
import { projectIntentGroups } from './projection-service.js'

/**
 * 新场景轻量推荐服务（只推新场景，不推复习）
 * 设计意图：把「已学场景 + 意图分布」与「未点亮的内置高频地图」喂给单次轻量 auxiliary LLM，
 * 直接输出 1 个下一步最该点亮的新场景及理由，消除选择疲劳；未配 Key 时优雅降级为启发式优先级推荐。
 */

export function listUnlitScenarios(
  map: ScenarioMap,
  tree: TreeStoreData,
  excludeIds: string[] = [],
): MapMicroScenario[] {
  const litMapIds = new Set(
    tree.nodes.map((n) => n.mapScenarioId).filter((id): id is string => Boolean(id)),
  )
  const litNames = new Set(tree.nodes.map((n) => n.name.trim()))
  const excluded = new Set(excludeIds)

  const candidates: MapMicroScenario[] = []
  for (const cat of map.categories) {
    for (const sc of cat.scenarios) {
      if (litMapIds.has(sc.id) || litNames.has(sc.name.trim()) || excluded.has(sc.id)) {
        continue
      }
      candidates.push({
        id: sc.id,
        categoryId: cat.id,
        categoryName: cat.name,
        name: sc.name,
        description: sc.description,
        priority: sc.priority,
      })
    }
  }
  return candidates
}

const LLMRecommendationPickSchema = z.object({
  scenarioId: z.string().min(1),
  reason: z.string().min(1),
})

export async function recommendNextScenario(
  options: { excludeIds?: string[] } = {},
  dataDir: string = DEFAULT_DATA_DIR,
): Promise<RecommendationResult | null> {
  const [map, tree] = await Promise.all([readScenarioMap(dataDir), readTreeData(dataDir)])
  const unlit = listUnlitScenarios(map, tree, options.excludeIds)
  if (unlit.length === 0) return null

  const sortedByPriority = [...unlit].sort((a, b) => a.priority - b.priority)
  const fallbackPick = sortedByPriority[0]

  const config = await loadAuxLLMConfig(dataDir)
  const hasModel = hasLLMAuthentication(config)

  if (!hasModel) {
    const reason =
      tree.nodes.length === 0
        ? `最常碰到的日常开头，学完马上用得上`
        : `平时高频会遇到的场合，顺手收进目录`
    return {
      scenario: fallbackPick,
      reason,
      source: 'heuristic',
    }
  }

  const learnedNames = tree.nodes.filter((n) => n.parentId !== null).map((n) => n.name)
  const intents = projectIntentGroups(tree).map((g) => `${g.category}(${g.totalCount})`)
  const pool = sortedByPriority.slice(0, 18)

  try {
    const pick = await chatCompleteJson(
      {
        config,
        dataDir,
        caller: '首页推荐',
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
              intentCoverage: intents,
              candidates: pool.map((c) => ({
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

    const matched = pool.find((c) => c.id === pick.scenarioId) ?? fallbackPick
    return {
      scenario: matched,
      reason: pick.reason.trim(),
      source: 'llm',
    }
  } catch {
    return {
      scenario: fallbackPick,
      reason: `平时经常会碰到，学完就能直接开口`,
      source: 'heuristic',
    }
  }
}
