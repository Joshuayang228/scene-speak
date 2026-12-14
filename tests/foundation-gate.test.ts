import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

function collectTsxFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry)
    const stat = statSync(full)
    if (stat.isDirectory()) {
      if (entry === 'foundation' || entry === 'node_modules') continue
      collectTsxFiles(full, out)
    } else if (entry.endsWith('.tsx')) {
      out.push(full)
    }
  }
  return out
}

/**
 * 跨项目 UI Foundation 防退化门禁模板。
 * 拷贝到新项目的 `__tests__/unit/foundation-gate.test.ts` 后即可自动拦截原生未主题化控件、裸 ring 样式与魔法 z-index。
 */
describe('UI Foundation enforcement gate', () => {
  const srcRoot = path.resolve(process.cwd(), 'src/components')
  const files = collectTsxFiles(srcRoot)

  it('禁止在业务组件中直接使用原生 <select> 或 type="date"（须复用 SelectField / DateField）', () => {
    const violations: string[] = []
    for (const file of files) {
      const text = readFileSync(file, 'utf8')
      if (/<select\b/.test(text)) violations.push(`${file}: 原生 <select>`)
      if (/type=["']date["']/.test(text)) violations.push(`${file}: 原生 type="date"`)
    }
    expect(violations).toEqual([])
  })

  it('禁止不带显式颜色类的裸 ring-1/2/4/8（防止 Tailwind v4 默认 currentColor 黑框）', () => {
    const violations: string[] = []
    for (const file of files) {
      const text = readFileSync(file, 'utf8')
      const matches = text.match(/className="[^"]*\bring-(?:1|2|4|8)\b[^"]*"/g) ?? []
      for (const m of matches) {
        if (!/\bring-(?:\[|[a-z]+-\d|current|transparent|white|black)/.test(m)) {
          violations.push(`${file}: ${m.slice(0, 80)}`)
        }
      }
    }
    expect(violations).toEqual([])
  })

  it('禁止在业务组件中手写魔法数字 z-[N]（须使用 Z_INDEX 或 var(--z-*) 层级阶梯）', () => {
    const violations: string[] = []
    for (const file of files) {
      const text = readFileSync(file, 'utf8')
      const matches = text.match(/\bz-\[\d+\]/g) ?? []
      for (const m of matches) {
        violations.push(`${file}: 魔法层级 ${m}`)
      }
    }
    expect(violations).toEqual([])
  })
})
