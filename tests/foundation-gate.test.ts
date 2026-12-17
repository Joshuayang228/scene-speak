import { describe, expect, it } from 'vitest'
import { auditMrcapUi, formatMrcapGateViolations } from 'mrcap-ui/gate'

/**
 * 复用 mrcap-ui/gate 提供的 TypeScript AST 防退化门禁，
 * 自动拦截原生未主题化表单、裸 ring/divide、魔法 z-index 与样式契约漂移。
 */
describe('mrcap-ui Foundation enforcement gate', () => {
  it('业务组件与样式表满足全部 mrcap-ui AST 防退化门禁', () => {
    const violations = auditMrcapUi({
      srcDir: 'src/components',
      cssPath: 'src/index.css',
    })
    expect(violations, formatMrcapGateViolations(violations)).toEqual([])
  })
})
