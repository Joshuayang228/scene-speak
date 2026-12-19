import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { auditMrcapUi, formatMrcapGateViolations } from 'mrcap-ui/gate'

/**
 * 复用 mrcap-ui/gate 提供的 TypeScript AST 防退化门禁，
 * 自动拦截原生未主题化表单、裸 ring/divide、魔法 z-index 与样式契约漂移。
 */
describe('mrcap-ui Foundation enforcement gate', () => {
  // Git 标签与锁文件曾分别指向两个版本。校验安装结果，避免只改清单却继续验收旧版。
  it('组件库标签、锁文件和本地安装版本一致', () => {
    const manifest = JSON.parse(readFileSync('package.json', 'utf8'))
    const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')).packages
    const installed = JSON.parse(readFileSync('node_modules/mrcap-ui/package.json', 'utf8'))
    const spec = manifest.dependencies['mrcap-ui']
    expect(spec).toBe(`github:Joshuayang228/mrcap-ui#v${installed.version}`)
    expect(lock[''].dependencies['mrcap-ui']).toBe(spec)
    expect(lock['node_modules/mrcap-ui'].version).toBe(installed.version)
  })

  it('业务组件与样式表满足全部 mrcap-ui AST 防退化门禁', () => {
    const violations = auditMrcapUi({
      srcDir: 'src',
      cssPath: 'src/index.css',
    })
    expect(violations, formatMrcapGateViolations(violations)).toEqual([])
  })
})
