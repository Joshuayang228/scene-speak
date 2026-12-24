/**
 * 背景：src/components/UsagePanel.tsx 直接由 mrcap-kit/settings-source 渲染并受单测门禁逐字校验，
 *       其模板固定以类型导入方式引用 `../../server/usage-ledger`。
 * 设计意图：本仓真实服务端账本实现位于 server/services/usage-ledger.ts，前端与安卓离线端共享
 *           shared/usage.ts 中的类型契约。此文件仅作纯类型转发，满足模板导入路径而不引入任何服务端运行依赖。
 * 关键约束：仅允许 `export type`，严禁在此文件添加值导出或引入 Node / Express / 存储层运行时模块。
 */
export type { UsageRecord } from '../shared/usage.js'
