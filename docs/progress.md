# 英语学习 — 进展记录

> **对内账本**。按时间顺序追加，新内容在下方。AI 在每次实质推进后追加，同时更新顶部「进展总览」。  
> 用户可见变更另见 `changelog.md`。

## 进展总览

| 阶段 | 状态 | 一句话 | 文档 |
|---|---|---|---|
| ① 业务模型与冷启动初始化 | ✅ 完成 | 敲定场景口语成长体系、4 张核心模块卡与项目工程素坯 | [product-module-map.md](./modules/product-module-map.md) |
| ② 技术调研与架构设计 | ✅ 完成 | 参考 `../my-agent/` 与本机环境，落盘全栈 TS 架构与确定性 TTS/STT 方案 | [architecture.md](./architecture.md) |
| ③ MVP 核心实现与验证 | ✅ 完成 | 全栈 TS MVP、L2 Foundation UI、CEFR 6 意图与 4 组 22 场景、6 思维差异与去 AI 味提示词底线全量通过门禁 | [architecture.md](./architecture.md) |

**卡点**：无

> 规范见 L2 `积核/项目/AGENTS.md` §进展文档规范：**只追阶段 · 每行挂文档 · 明细另存 `*_明细.md`**。
> 状态三档：`✅ 完成` / `⏳ 进行中` / `❌ 未开始`；能自动算的数字交给脚本，不手写。

---

## 进展记录

### 2026-12-13 项目冷启动与业务定稿

- 【完成】按 L2 规范从 `_template/code-project/` 初始化项目骨架，配置 L4 `AGENTS.md` 与 `CLAUDE.md` 薄入口
- 【完成】沉淀 4 张核心业务模块卡（`scenario-intent-tree`、`expression-card`、`scenario-recommendation`、`voice-practice`）与模块地图
- 【决策】确立「物理场景为主树 + 心理触发条件为统计视图」、「确定性 API 与专职轻量 Agent 分离」、「纯语音无打字」、「5+1 对称逻辑总分拆解」等 6 项核心决策，记入 `docs/decisions.md`
- 【想法】下一阶段先读取隔壁 `../my-agent/` 的 Agent 架构，结合本地免费高质量 TTS / STT 方案完成 `docs/architecture.md`
- 【完成】完成阶段 ② 与阶段 ③：参考 `../my-agent/` 的 LLM 配置工厂与「宋烟青/曜石暗」语义设计语言，落盘纯 TypeScript + 标准 API 全栈 MVP，并通过 Vitest 单元门禁（6/6）、`tsc --noEmit` 与 `vite build` 生产构建
- 【完成】接入 L2 通用 UI Foundation 模板（29 个基础原语、`tokens.css` 四套语义主题、`public/startup.js` 零闪屏脚本与 `tests/foundation-gate.test.ts` 防退化门禁），全量业务页面已迁移至 `SurfaceCard` / `ModalShell` / `ActionButton` / `IconButton` / `SegmentedControl` / `TextField` / `Switch` / `Badge` / `EmptyState`
- 【完成】完成全站信息架构减法与体验收口：打通 DeepSeek 官方 TTS/ASR 与流式 WAV 头修复、移植 `my-agent` 设置页控件与连通测试、拆分独立首页（`下一步推荐` / `随手记` 双模式）与专注复习页、弹窗试听、连播高亮与 1.8s 盲听停顿，并全量同步更新 `architecture.md`、4 张模块卡与 `changelog.md`
- 【完成】完成第二轮极致减法与权威标准校对：首页收拢为单框居中呼吸布局（双行推荐占位 + 框内右上刷新 + 可选关闭推荐理由）、对齐 `my-agent` 全局隐形细滚动条并反哺 L2 `_template/ui-foundation/`、侧栏改默认折叠 + 3 级递归汇总、参考地图升级宽屏多选批量生成、卡片收口为点卡展开全白一体极简样式；全盘对齐 CEFR《*Threshold 1990*》6 大意图 + 4 组 22 纯物理场景 + 6 维中英差异标签（设置页内嵌「学习体系与科学依据」），并新建 `server/prompts/baseline.ts` 统一落地去 AI 味与 CANCODE 真人口语提示词底线
