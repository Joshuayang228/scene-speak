import {
  ALL_LOGIC_TAGS,
  LOGIC_TAG_META,
  type IntentProjectionGroup,
  type LogicProjectionGroup,
  type TreeStoreData,
} from '../../shared/types.js'

/**
 * 双视角与 5+1 逻辑透视动态统计投影（纯确定性函数，零持久化冗余）
 * 不变量：
 * 1. 只聚合实际标注了 intent 的表达，纯事务性表达（intent === null）不污染意图视图。
 * 2. 5+1 逻辑标签完整闭环输出，按当前已学覆盖数降序或固定顺序展示。
 */

export function projectIntentGroups(data: TreeStoreData): IntentProjectionGroup[] {
  const map = new Map<string, IntentProjectionGroup>()

  for (const expr of data.expressions) {
    if (!expr.intent) continue
    const category = expr.intent.category.trim()
    if (!category) continue

    let group = map.get(category)
    if (!group) {
      group = {
        category,
        totalCount: 0,
        learningCount: 0,
        masteredCount: 0,
        expressionIds: [],
      }
      map.set(category, group)
    }

    group.totalCount += 1
    if (expr.mastery === 'mastered') {
      group.masteredCount += 1
    } else {
      group.learningCount += 1
    }
    group.expressionIds.push(expr.id)
  }

  return Array.from(map.values()).sort((a, b) => b.totalCount - a.totalCount)
}

export function projectLogicGroups(data: TreeStoreData): LogicProjectionGroup[] {
  const map = new Map<string, LogicProjectionGroup>()

  for (const tag of ALL_LOGIC_TAGS) {
    map.set(tag, {
      tag,
      polarity: LOGIC_TAG_META[tag].polarity,
      totalCount: 0,
      expressionIds: [],
    })
  }

  for (const expr of data.expressions) {
    const seenInExpr = new Set<string>()
    for (const item of expr.structure.logicItems) {
      if (seenInExpr.has(item.tag)) continue
      seenInExpr.add(item.tag)
      const group = map.get(item.tag)
      if (group) {
        group.totalCount += 1
        group.expressionIds.push(expr.id)
      }
    }
  }

  return Array.from(map.values())
}
