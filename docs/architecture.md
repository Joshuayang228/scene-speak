# 系统架构

> **技术维**总图。架构变更时更新此文件。  
> 产品横切入口：[`modules/product-module-map.md`](./modules/product-module-map.md) · 质量总控：[`quality.md`](./quality.md)

## 项目愿景

一个纯本地运行、基于物理场景与声音直觉的个人英语口语与听力成长系统；通过全栈 TypeScript、开放本地 JSON 存储、确定性音频缓存以及参考 `../my-agent/` 精简移植的多 Provider 轻量 Agent 层，实现低延迟、零黑盒、高扩展的个人语言知识库。

## 技术栈

| 层级 | 技术选择 | 选型依据 |
|------|----------|----------|
| 运行时 | Node.js 22 + TypeScript | 与 L3 偏好及 `../my-agent/` 一致，全栈统一语言与共享类型 |
| 前端 UI | React 19 + Vite + TailwindCSS v4 + Zustand + Lucide | 移动端/桌面端自适应，后续套 Capacitor 打包安卓 APK 零重写 |
| 本地后端 | Express / Hono（TypeScript，本地端口服务） | 极轻 REST API + 静态音频/页面托管，支持局域网手机直接访问 |
| 共享契约 | `shared/`（TypeScript + Zod v4） | 前后端与持久化 Schema 单一事实源，修改接口一处同步校验 |
| 本地存储 | 开放 JSON 文件（原子写盘）+ 本地音频缓存 | 人类可读、无原生编译负担，方便未来与外部本地 Agent 直接互通 |
| LLM 适配 | 参考 `../my-agent/electron/main/llm/` 精简移植 | 唯一配置工厂 + 多 Provider 路由（OpenAI 兼容 / Gemini / Anthropic），辅助调用自动关 thinking |
| TTS 配音 | DeepSeek `/tools/tts`（自动识别，返回 WAV + 流式头部修正）& OpenAI `/audio/speech` | 纯 HTTP API，按内容哈希永久缓存至本地 `data/audio/`，前端 `playbackRate` 统一控制 `0.8x / 1x / 1.5x` |
| STT 识别 | DeepSeek `/tools/asr`（自动识别，16kHz PCM WAV）& OpenAI `/audio/transcriptions` | 前端 `MediaRecorder` 录音后统一转码为 16-bit PCM WAV 上传，桌面与手机体验一致 |
| 设计基础 | L2 `_template/ui-foundation/`（29 基础原语 + 4 语义主题 + `startup.js` + 门禁） | 与 `../my-agent/` 同源，无顶栏两栏布局（首页学新 / 侧栏复习），`tests/foundation-gate.test.ts` 防退化 |
| 测试质量 | Vitest + `tests/foundation-gate.test.ts` + TypeScript `tsc --noEmit` | 领域不变量 + UI Foundation 防退化双门禁 |

## 整体架构

```text
[前端 UI 层 (React 19 + Zustand · src/)]
   │  REST API（同源 localhost / 局域网，共享 shared/ Zod DTO）
   ▼
[本地 API / 业务编排层 (server/routes/ + server/services/)]
   ├─► 确定性服务（绝不绕道 Agent）
   │     ├─ tree-service.ts        物理场景树 CRUD、重构事务落盘、掌握状态切换
   │     ├─ projection-service.ts  从唯一数据源动态投影「CEFR 6 意图」与「6 思维差异」统计视图
   │     └─ tts-service.ts         确定性 TTS 合成 + 流式 WAV 头修正 + data/audio/<hash>.wav|mp3 缓存
   ├─► 轻量推荐 API
   │     └─ recommendation-service.ts  组装已学摘要 + 未学地图 → 单次 auxiliary LLM 推荐
   ├─► 统一提示词底线（server/prompts/baseline.ts）
   │     └─ 中文去 AI 味底线 + CANCODE 英文真人口语底线（发声类统一注入，纯结构整理跳过）
   └─► 专职轻量 Agent 层（无联网、无无关工具）
         ├─ gardener-agent.ts      场景/想法/台词 → 表达卡片生成（CEFR 6 意图 + 6 差异标签归一化）+ 树重构预览
         └─ coach-agent.ts         纯语音情景口语对练（3～5 轮）+ 卡壳表达提炼（无写树权限）
               │
               ▼
[外部服务适配层 (server/llm/ + server/services/stt-service.ts)]
   ├─ config-factory.ts            唯一配置工厂（primary / auxiliary / tts / stt）
   ├─ client.ts                    多 Provider 路由 + 指数退避重试 + Zod 结构化输出
   └─ stt-service.ts               DeepSeek /tools/asr & OpenAI Whisper STT 适配器
               │
               ▼
[本地存储层 (server/storage/ → data/)]
   ├─ data/tree.json               唯一数据源（2～3 层物理场景树 + 表达卡片，原子写盘）
   ├─ data/scenario_map.json       CEFR 4 组 22 个纯物理生活场景静态蓝图
   ├─ data/settings.json           本地模型/语音/界面偏好配置（.gitignore 忽略，不入库）
   └─ data/audio/*.wav|mp3         确定性 TTS 音频缓存
```

## 分层与依赖方向

- **允许方向**：`src/` → `shared/`；`server/routes/` → `server/services/` / `server/agents/` → `server/llm/` / `server/storage/` → `shared/`。
- **禁止反向依赖**：
  - `server/storage/`、`server/llm/` 禁止依赖 `server/services/`、`server/agents/` 或 `server/routes/`。
  - `server/agents/coach-agent.ts` 禁止直接导入 `server/storage/`（无写树权限）。
  - 确定性能力（TTS 配音、状态切换、树 CRUD、意图统计投影）禁止调用 Agent。
  - 业务层与 Agent 禁止手拼 `apiKey` / `baseUrl` / `model`，一律经 `server/llm/config-factory.ts` 装配。

## 目录结构

```text
英语学习/
├── AGENTS.md                 # L4 项目权威规则
├── CLAUDE.md                 # @AGENTS.md 薄入口
├── agent-skills/             # 协作 SOP 技能库
├── docs/                     # 四维文档（modules / architecture / quality / 账本）
├── shared/                   # 前后端共享类型、Zod Schema、5+1 逻辑标签枚举
├── server/
│   ├── index.ts              # 本地服务入口（挂载 API + 静态资源/音频）
│   ├── routes/               # REST 路由（只做参数校验与调服务）
│   ├── services/             # 确定性服务（树 CRUD、意图投影、TTS 缓存、轻量推荐）
│   ├── agents/               # 专职轻量 Agent（gardener / coach）
│   ├── llm/                  # 唯一配置工厂 + 多 Provider 适配（参考 my-agent）
│   ├── stt/                  # 标准 STT API 适配器
│   └── storage/              # 原子 JSON 读写与路径防穿越校验
├── src/                      # React 19 前端（移动端/桌面端自适应）
│   ├── stores/               # Zustand 状态管理
│   ├── services/             # 前端 API 客户端与音频/语音识别封装
│   ├── components/           # 场景/意图树、表达卡片、推荐卡片、盲听播放器、语音对练
│   └── App.tsx
├── data/                     # 本地开放数据（tree.json / scenario_map.json / audio/）
└── tests/                    # Vitest 单元测试与契约不变量测试
```

## 核心数据流

### 1. 点亮推荐新场景 → 收录入树

```text
首页加载 → GET /api/recommendation（已学摘要 + scenario_map.json → auxiliary LLM）
  → 展示 1 个推荐新场景 + 理由
  → 用户点击点亮 → POST /api/gardener/generate-scenario（园丁 Agent 生成 3～4 条表达 + 5+1 逻辑）
  → 用户勾选确认 → POST /api/tree/expressions/batch（确定性落盘 data/tree.json）
  → 前端按需触发 GET /api/tts（确定性合成并缓存 data/audio/<hash>.mp3）
```

### 2. 双视角切换与逻辑透视（纯确定性，零 LLM）

```text
data/tree.json（唯一物理场景树）
  ├─► 按场景视图：直接按 2～3 层物理场景渲染
  ├─► 按意图视图：projection-service 动态聚合所有带 intent 的表达 + 掌握度计数
  └─► 逻辑透视视图：按 5+1 逻辑标签枚举动态筛选同类表达
```

### 3. 纯语音情景对练 → 卡壳沉淀

```text
用户选中场景/意图 → 开始语音对练（无打字框）
  → 用户按住说话 → MediaRecorder 录音 → POST /api/stt（标准 STT API 转英文文本）
  → POST /api/coach/reply（陪练 Agent 生成下一轮情景回应）
  → GET /api/tts 自动语音播报
  → 结束对练 → POST /api/coach/summarize（传入本场景已学表达对照复盘）

## v2 演进补充（多语言独立分库、并发安全与 Android 单机版）

- **按语种独立分库**：桌面端 `en` 沿用 `data/tree.json`，其余语种（`ja / ko / es / fr / de`）落盘至 `data/tree.<lang>.json`（经 `TargetLanguageSchema` 白名单校验）；Android 端 IndexedDB 对应键 `tree` 与 `tree:<lang>`。
- **并发写安全**：桌面端经 `withTreeLock(dataDir)`、Android 端经 `withIdbTreeLock()` 对读—改—写过程串行化并在锁内锁定单次操作语种，避免并发丢更新与切语种竞态。
- **Android 单机原生桥接**：`src/mobile/native-runtime.ts` 在 `Capacitor.isNativePlatform()` 下替代 Express REST API；`AudioKeepAliveService.java` 与 `SceneSpeakNativePlugin.java` 提供熄屏连播 `mediaPlayback` 前台保活与 `FileProvider` 系统分享导出 JSON。
  → 3～5 轮结束 → 陪练输出卡壳表达摘要 → 用户一键转交园丁 Agent 提炼并收录入树
```

## 维护

- 只记慢变内容：分层、主数据流、目录边界  
- 实现细节以代码为准；产品横切看 `docs/modules/`
