import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { auditMrcapLlm, formatMrcapLlmGateViolations } from 'mrcap-llm/gate'
import { auditMrcapUi, formatMrcapGateViolations } from 'mrcap-ui/gate'

/**
 * 复用 mrcap-ui/gate 与 mrcap-llm/gate 提供的 TypeScript AST 防退化门禁，
 * 自动拦截原生未主题化表单、裸 ring/divide、魔法 z-index、裸模型 fetch 与硬编码凭据。
 */
describe('mrcap-ui & mrcap-llm enforcement gate', () => {
  // Git 标签与锁文件曾分别指向两个版本。校验安装结果，避免只改清单却继续验收旧版。
  it('中台依赖标签、锁文件和本地安装版本一致', () => {
    const manifest = JSON.parse(readFileSync('package.json', 'utf8'))
    const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')).packages
    for (const pkgName of ['mrcap-ui', 'mrcap-llm', 'mrcap-data', 'mrcap-eval'] as const) {
      const installed = JSON.parse(readFileSync(`node_modules/${pkgName}/package.json`, 'utf8'))
      const spec = manifest.dependencies[pkgName] ?? manifest.devDependencies[pkgName]
      expect(spec).toBe(`github:Joshuayang228/${pkgName}#v${installed.version}`)
      expect(lock[''].dependencies[pkgName] ?? lock[''].devDependencies[pkgName]).toBe(spec)
      expect(lock[`node_modules/${pkgName}`].version).toBe(installed.version)
    }
  })

  it('业务组件与样式表满足全部 mrcap-ui AST 防退化门禁', () => {
    const violations = auditMrcapUi({
      srcDir: 'src',
      cssPath: 'src/index.css',
    })
    expect(violations, formatMrcapGateViolations(violations)).toEqual([])
  })

  it('服务端与移动端源码满足全部 mrcap-llm AST 安全门禁', () => {
    const violations = ['server', 'src/mobile'].flatMap(srcDir => auditMrcapLlm({ srcDir }))
    expect(violations, formatMrcapLlmGateViolations(violations)).toEqual([])
  })
})
