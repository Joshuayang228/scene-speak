# 质量总控

## 用量核对

回接基线 1428458。mrcap-llm v0.4.0 负责服务商归属与语音计量，Web 使用 media 的 onUsage，移动端在命中缓存的分支结束后才调用 trackSpeechUsage。两端都将 custom 转回旧账本的“自定义服务”，沿用原单价键。

运行 npm test 与 npm run test:visual。检查缓存命中、失败重试、账本不可写、代理归属、旧版单价和混合账单。授权实测时使用临时目录，短句答疑一次、同句配音两次、识别一次应产生三条记录，只有答疑参与文本估价。检查日志中无凭据、原文及音频内容。模拟安卓桥不覆盖真机网络和麦克风。

## 模型中台回接对照

基线为 42e5559 和 mrcap-llm v0.2.2，迁移点为 827b65a，修复版使用 v0.3.1。运行 npm test 和 npm run test:visual。用模拟响应对照以下行为。

- OpenAI、Anthropic 对话与模型列表核对路径、鉴权头和结果。对象前的 [注]、[1] 不影响解析。
- 400 上下文过长、401、429、500 分别检查中文分类，模型列表限流与服务异常需保留状态码。
- Gemini 密钥移到 x-goog-api-key，代理需转发该头。OpenAI 官方根地址自动补 /v1。
- DeepSeek 官方域名自动识别。自建代理在语音设置分别指定配音和识别协议，对照音频格式、语言与缓存。模拟安卓桥检查保存、重开和账本，真实设备与付费服务另验。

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

### 2026-12-19 · mrcap-ui v0.7.0 浏览器人工抽查

以下为代用户进行的人工抽查记录，范围限于 `http://127.0.0.1:5194/` 的隔离测试环境（SceneSpeak `bbbf212`）。本次抽查未改动或保存测试数据及设置，未做完整验收。

| 范围 | 人工观察 |
| --- | --- |
| 布局与滚动 | 桌面约 1024px、内置浏览器约 340px。首页、侧栏和参考地图均未见明显横向溢出。窄屏参考地图可滚动到最后一组。 |
| 搜索与跳转 | 侧栏搜索 `iced` 返回两条结果，点击可进入「点咖啡」场景。 |
| 桌面输入 | 「记 1 句」输入后按钮启用，清空后禁用。 |
| 设置 | 语种下拉可用方向键和 Enter 选择。取消后重新打开，语种恢复为英语。设置内容可滚动。 |
| 未配置模型时的提示 | 首页「生成场景表达」和场景内「补一句」均提示先配置大模型 API Key。未验证生成结果或语音链路。 |

**样本观察与来源复核**　抽查者看到「点咖啡」中两张卡片均为「点一杯冰美式 / I really like this iced Americano.」。中文描述点单，英文表达喜好。仅凭页面观察无法判断是否回归。随后只读核对发现，临时数据文件中已有两条相同记录，来自此前自动验证重复写入的样本。该句对与 [核心测试样本](../tests/core-invariants.test.ts) 一致。此次观察不能证明界面重复渲染或模型生成有误。

## 与产品模块的关系

质量横切所有产品模块。各模块卡（`docs/modules/*.md`）中的「必测点」对应具体单元测试与验收场景；**不把测试体系本身当成产品模块**。

## 维护

- 新增门禁或分层策略 → 更新本文  
- 测试细节与覆盖清单以 `tests/` 目录为准，本文不镜像维护用例列表

### 2026-12-20 · 复合输入框

默认字号下检查侧栏搜索 13px、首页输入和推荐文案窄屏 15px / 桌面 14px。切换开新场景和记 1 句，输入或清空时外壳不跳动。独立设置输入保留触控尺寸。

480px 内置浏览器实测首页 15px，搜索 13px，搜索外框输入前后均为 33px，临时样本搜索 iced 命中。


### 2026-12-20 · 模型用量

用临时目录和回环模型服务验证文本、结构化请求的调用来源与数据目录，覆盖 12 路并发、损坏账本、缓存计价和未上报用量。

## 页面视觉回归

修改组件、字号、间距、主题或布局后，在 Windows 上运行以下独立检查。使用锁定版本的 Playwright Chromium 和系统中文字体，其他系统的字体栅格化可能不同。

```sh
npm ci
npx playwright install chromium
npm run test:visual
```

共 32 张，覆盖首页双模式、移动侧栏、搜索、设置、地图首尾、表达卡、语音开始与提示、空状态。触屏另查四个主要按钮上下边缘的实际命中。场景树只在临时目录创建，接口使用固定响应，禁用朗读，不验证真实模型和麦克风。

基准位于 `tests/visual/baseline`，三组视口为 desktop 1080×820、narrow 340×820、touch 390×820，DPR 均为 1。常规检查只读基准，差异图见 `test-results/`。先核对原图、实际图与差异图。确认设计改动后，在刚构建的产物上运行 `npx playwright test --project=narrow --update-snapshots=changed`，按需替换项目名。新增截图使用 `--update-snapshots=missing`。逐张检查 Git 变更并重跑常规检查，避免把无关变化写入基准。
截图记录指定视口内的状态。新增长页面或内部滚动容器时，需显式滚到目标内容再截图，首屏通过无法证明下方布局正确。

## 中台回归范围

- `npm test` 覆盖五个中台包（`mrcap-ui`、`mrcap-llm`、`mrcap-data`、`mrcap-eval`、`mrcap-kit`）的安装版本，语音协议与旧缓存、数据损坏保护、固定点单评测与 `UsagePanel` 模板一致性门禁。用 `npm test -- tests/scene-eval.test.ts` 可单跑评测。
- **Kit 用量面板同步与边界**：`src/components/UsagePanel.tsx` 由固定版本 `mrcap-kit/settings-source` 的 `renderSettingsSource({ appName })` 渲染，并由 `tests/foundation-gate.test.ts` 仅对该文件做逐字一致性校验（允许 CRLF）。`src/components/Modals.tsx` 通过模块级稳定引用按 `Capacitor.isNativePlatform()` 注入 `idbReadUsage`，Web 端留空走默认 `/api/usage/records`。不同步 Kit 的 `SettingsModal.tsx`（保留本仓多语言、语音与学习体系设置）和服务端 `server/usage-ledger.ts` 实现（本仓实现仍在 `server/services/usage-ledger.ts`）；根目录 `server/usage-ledger.ts` 仅作 `shared/usage.ts` 的纯类型转发以兼容模板导入，禁止添加服务端运行依赖。升级 `mrcap-kit` 时：同步更新 `package.json` 与 `package-lock.json` 标签并安装 → 用 `renderSettingsSource({ appName })` 重新渲染覆盖 `src/components/UsagePanel.tsx` → 核对 `Modals.tsx` 的 `loadRecords` 注入契约与单价/估价/语音展示无变化 → 跑 `npm test` 与 `npm run test:visual`（不擅改截图基准）。
- 点单评测经过场景生成 Agent、中台 JSON 解析与用量账本，模拟模型响应。检查点单、尺寸、打包与付款的固定表达模式、四轮数量和规范化重复。对比基线时同时核对质量退步和输入、输出 Token 差值。模拟数字仅用于验证计量链路，不能说明真实模型质量或费用。
- Web 服务端语音由 mrcap-llm/media 处理，保留原有完整接口前缀和本地文件缓存。安卓独立运行时仍使用 CapacitorHttp、IndexedDB 和原生二进制传输，需单独真机验收。
- mrcap-data 负责路径边界、设置与用量记录的缺省读取和 JSON 原子写入。场景树的首次建档、语种锁、队列和 Schema 保留在应用中。

- 移动端消费 mrcap-llm 主出口的完整响应、语音请求与 WAV 修复，保留 CapacitorHttp 二进制传输。测试用模拟桥核对 v3 音频缓存键、代理路径与识别语言。
- `tests/visual/native-usage.spec.ts` 在 Chromium 的触屏项目中模拟 Android 平台，使用隔离 IndexedDB 和模拟响应，验证跨刷新累计与 Web 接口隔离。该检查不覆盖真机网络、麦克风或实际模型质量。
