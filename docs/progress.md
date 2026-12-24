# 英语学习 — 进展记录

> **对内账本**。按时间顺序追加，新内容在下方。AI 在每次实质推进后追加，同时更新顶部「进展总览」。  
> 用户可见变更另见 `changelog.md`。

## 进展总览

| 阶段 | 状态 | 一句话 | 文档 |
|---|---|---|---|
| ① 业务模型与冷启动初始化 | ✅ 完成 | 敲定场景口语成长体系、4 张核心模块卡与项目工程素坯 | [product-module-map.md](./modules/product-module-map.md) |
| ② 技术调研与架构设计 | ✅ 完成 | 参考 `../my-agent/` 与本机环境，落盘全栈 TS 架构与确定性 TTS/STT 方案 | [architecture.md](./architecture.md) |
| ③ MVP 核心实现与验证 | ✅ 完成 | 全栈 TS MVP、L2 Foundation UI、CEFR 6 意图与 4 组 22 场景、6 思维差异与去 AI 味提示词底线全量通过门禁 | [architecture.md](./architecture.md) |
| ④ v2 多语言分库与 Android 正式发版 | ✅ 完成 | 表达编辑/场景管理/搜索/语料导入、6 语种独立分库、Android 熄屏保活与原生分享、GitHub Actions 签名 Release APK (`v0.2.0`) 与并发写安全加固 | [v2-roadmap.md](./requirements/v2-roadmap.md) |
| ⑤ UI 依赖与样式同步 | ✅ 完成 | mrcap-ui v0.9.0、紧凑主题选择器、依赖一致性检查 | [质量总控](quality.md) |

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

### 2026-12-14 ～ 2026-12-16 开源发布、v2 演进与代码评审加固

- 【完成】创建公开仓库 `Joshuayang228/scene-speak`（MIT），同步上线个人网站 `AIthoughts.cn` 多页面与境内直链分发，配置 GitHub Actions 正式签名 Release APK 流水线并发布 `v0.2.0`
- 【完成】按 `docs/requirements/v2-roadmap.md` 完成三阶段演进：表达编辑/场景管理/搜索/待巩固筛选/语料导入、6 语种独立分库引擎、Android 熄屏后台连播保活与系统分享导出 JSON
- 【完成】修复静态代码评审发现的 4 项工程缺陷：桌面与 Android 端树写入串行互斥锁（防并发丢更新与切语种竞态）、多语言对练复盘提示词与已学表达对照、换首选/改主句自动清空失效旧拆块，以及架构与进度文档同步

### 2026-12-19 UI 依赖与样式同步

- 将清单 v0.2.0 与锁定包 v0.1.0 统一升级至 v0.7.0。补齐版本一致性回归，组件门禁扩至整个 src。
- 迁移 19 处小数字号和 87 处 11–15px 固定字号，侧栏搜索复用 TextField，保留原有搜索、清空与外框行为。

### 2026-12-20 · 接入 mrcap-llm 中台

接入 `mrcap-llm#v0.1.2`，删除本地副本 `src/shared/provider-presets.ts`，将 `server/llm/client.ts` 收敛为中台薄适配层，并将 `recommendation-service` / `stt-service` / `tts-service` 的本机免密判断统一迁至 `allowsKeylessConnection()`；`tests/foundation-gate.test.ts` 同步启用 `mrcap-llm/gate` 门禁与双中台版本一致性校验。

### 2026-12-20 · 复合输入框

升级 mrcap-ui v0.7.1。侧栏搜索将纵向留白移入实际输入区，首页四行输入与推荐文案共享字号和行高，修复两个外壳的聚焦边框。


### 2026-12-20 · 模型用量

设置中的模型用量接入八个生成入口，支持按日期、功能、模型筛选与本机价格估算。

## 主题选择器同步

设置页接入 mrcap-ui v0.9.0 紧凑主题选择器，新增窄屏文字、触控高度、回车选择与点击恢复检查。

### 2026-12-24 · 用量面板回接 mrcap-kit

- 【完成】使用 `mrcap-kit@0.3.1` 的 `mrcap-kit/settings-source`（`renderSettingsSource`）渲染 `src/components/UsagePanel.tsx`，新增纯类型转发文件 `server/usage-ledger.ts` 对接 `shared/usage.ts`；`Modals.tsx` 改用模块级稳定引用按 `Capacitor.isNativePlatform()` 注入 `idbReadUsage`（Web 走默认），并在 `tests/foundation-gate.test.ts` 与 `docs/quality.md` 补齐单文件一致门禁及升级边界说明。
