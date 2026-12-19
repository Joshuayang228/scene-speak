# 质量总控

> **质量维入口**（Unit / 集成或 Eval / E2E）。  
> 场景与测试真相以仓库测试代码为准。

## 分层与门禁

| 层 | 目的 | 命令 | 门禁 |
|----|------|------|------|
| Unit | 确定性逻辑（树 CRUD、CEFR 6 意图与 6 差异标签归一化、TTS 缓存键、流式 WAV 头修正、配置工厂、路径防穿越）+ UI Foundation 防退化门禁（`tests/foundation-gate.test.ts`） | `npm test`（`vitest run`） | commit 前必过 |
| 类型检查 | 前后端共享契约与 Strict TS 校验 | `npm run typecheck`（`tsc --noEmit`） | commit 前必过 |
| 生产构建 | 前端打包与服务端编译校验 | `npm run build` | 涉构建/发版/大改动必过 |

## UI 依赖升级

`tests/foundation-gate.test.ts` 检查 mrcap-ui 的 Git 标签、锁文件根依赖、锁定包版本与本地安装版本，并扫描整个 `src` 和 `src/index.css`。升级时同步提交两个包文件，在干净目录执行 `npm ci`、`npm test` 和 `npm run build`。手工检查侧栏搜索与设置页的键盘操作、保存及窄屏布局。

## 与产品模块的关系

质量横切所有产品模块。各模块卡（`docs/modules/*.md`）中的「必测点」对应具体单元测试与验收场景；**不把测试体系本身当成产品模块**。

## 维护

- 新增门禁或分层策略 → 更新本文  
- 测试细节与覆盖清单以 `tests/` 目录为准，本文不镜像维护用例列表
