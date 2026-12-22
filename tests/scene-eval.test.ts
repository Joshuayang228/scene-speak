import { expect, it, vi } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { auditEvalCaseTitles, compareEvalReports, runEvalSuite, type EvalCaseDefinition } from 'mrcap-eval'
import { readUsage } from '../server/services/usage-ledger.js'
import { generateScenarioExpressions } from '../server/agents/gardener-agent.js'
import { GeneratedExpressionDraftSchema } from '../shared/types.js'

const input = { categoryName: '餐饮', scenarioName: '点咖啡', description: '先点冰美式，再选尺寸、打包、付款' }
type Output = Awaited<ReturnType<typeof generateScenarioExpressions>>['drafts']

// 只判定这道固定题的四个意图。自然度和其他场景仍需独立评测。
const cases: EvalCaseDefinition<typeof input, Output>[] = [{
  id: 'coffee', suiteId: 'scene', description: '点咖啡 · 点单与对话推进', difficulty: 'basic',
  input, required: true, graders: [{
    name: '点单意图与去重',
    evaluate({ output }) {
      const violations = []
      const lines = output.map(d => d.primaryText.toLowerCase().replace(/['’]/g, '').replace(/[^a-z]+/g, ' ').trim())
      if (lines.length !== 4) violations.push('轮次不足或过多')
      if (new Set(lines).size !== lines.length) violations.push('表达重复')
      if (!/^(can i (get|have)|could i (get|have)|id like|ill have) an iced americano\b/.test(lines[0] ?? '')) {
        violations.push('首句未按要求点冰美式')
      }
      if (lines[1] !== lines[0] && !/\b(small|medium|large)\b/.test(lines[1] ?? '')) violations.push('尺寸回复不匹配')
      if (!/\b(to go|takeaway|take out)\b/.test(lines[2] ?? '')) violations.push('打包回复不匹配')
      if (!/\b(pay|card|cash)\b/.test(lines[3] ?? '')) violations.push('付款回复不匹配')
      return { pass: !violations.length, violations }
    },
  }],
}]

it.each([
  ['Can I get an iced Americano?', 'A medium, please.', null],
  ['I really like this iced Americano.', 'A medium, please.', '首句未按要求点冰美式'],
  ['Can I get an iced Americano?', 'Can I get an iced Americano?', '表达重复'],
  ['Can I get an iced Americano?', 'CAN I GET   an iced Americano!', '表达重复'],
  ['Can I get an iced Americano?', 'Make it hot, please.', '尺寸回复不匹配'],
] as const)('离线场景评测 %s / %s', async (first, second, expected) => {
  const dir = await mkdtemp(join(tmpdir(), 'eval-scene-'))
  try {
    await writeFile(join(dir, 'settings.json'), JSON.stringify({
      llm: { provider: 'openai', baseUrl: 'http://127.0.0.1:1/v1', model: 'fixture' },
      auxLlm: {}, stt: {}, tts: {},
    }))
    const expressions = [first, second, 'To go, please.', 'Can I pay by card?'].map((primaryText, i) =>
      ({ situation: ['点一杯冰美式', '选尺寸', '打包', '付款'][i], primaryText, structure: {} }))
    const frame = { choices: [{ delta: { content: JSON.stringify({ expressions }) } }],
      usage: { prompt_tokens: 100, completion_tokens: 50 } }
    vi.stubGlobal('fetch', async () => new Response('data: ' + JSON.stringify(frame) + '\n\ndata: [DONE]\n\n'))
    expect(auditEvalCaseTitles(cases)).toEqual([])
    const report = await runEvalSuite({
      cases, mode: 'mock',
      targetRunner: async ({ caseDef }) => {
        const output = (await generateScenarioExpressions(caseDef.input, dir)).drafts
        const usage = (await readUsage(dir))[0]?.usage
        return { output, usage: usage ?? undefined }
      },
    })
    expect(report.totalModelCalls).toBe(0)
    const trial = report.cases[0].trials[0]
    expect(trial.error).toBeUndefined()
    expect(trial.graderResults[0].result.violations).toEqual(expected ? [expected] : [])
    expect(report.pass).toBe(expected === null)
    const baseline = await runEvalSuite({
      cases, mode: 'mock',
      targetRunner: async () => ({
        output: trialOutput(),
        usage: { promptTokens: 90, completionTokens: 55 },
      }),
    })
    function trialOutput(): Output {
      return ['Can I have an iced Americano?', 'Medium, please.', 'To go.', 'Card, thanks.']
        .map((primaryText, i) => GeneratedExpressionDraftSchema.parse({ ...expressions[i], primaryText }))
    }
    const diff = compareEvalReports(baseline, report)
    expect(diff.regressedCount).toBe(expected === null ? 0 : 1)
    expect(diff.usageDelta).toEqual({ promptTokens: 10, completionTokens: -5 })
    expect((await readUsage(dir)).map(row => row.caller)).toEqual(['场景生成'])
  } finally {
    vi.unstubAllGlobals()
    await rm(dir, { recursive: true, force: true })
  }
})
