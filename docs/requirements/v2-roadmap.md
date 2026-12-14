# SceneSpeak v2 功能演进需求与技术方案

> 状态：待确认 · 范围：桌面端 Web + Android 单机 APK 双端全同步  
> 明确不做：复习提醒/遗忘曲线、电脑↔手机自动同步（继续沿用本地 JSON 导出/导入）

---

## 1. 需求背景（Why）

v1 已跑通「开场景 → 记表达 → 拆逻辑 → 听原声 → 纯语音对练」主链路并完成 Android 单机打包。随着日常场景和表达数量增长，以及项目正式定位为通用多语言场景口语工具 `SceneSpeak`，出现三类实际缺口：

1. **日常高频维护与检索缺口**：无法直接编辑已有表达措辞、重命名/删除场景、只筛/只连播「待巩固」表达、跨场景搜索旧句子，也无法从美剧字幕/播客段落批量提取地道表达。
2. **多语言通用能力缺口**：当前底层提示词、6 维思维差异标签与语音对练仍写死英语，尚未支持按语种独立分库学习（如英语 / 日语 / 韩语 / 西班牙语等）。
3. **Android 深度使用与发版缺口**：通勤熄屏时 WebView 连播会中断；导出 JSON 仍走浏览器下载而非系统分享；缺少签名 Release APK 的自动化构建流水线。

---

## 2. 功能目标（What）

按「每步独立完整、独立可验证、独立提交推送」原则拆分为 3 个阶段：

### Step 1：核心学习与维护体验闭环
1. **单条表达编辑**：卡片展开态支持点击「编辑」，可修改 `situation`（简短情境）、`primaryText`（首选整句）及 `variants`（备选说法文本与语气提示），保存即持久化。
2. **场景重命名与删除**：侧边栏场景节点支持重命名；支持删除空场景（或二次确认删除含表达的场景，避免误删）。
3. **「待巩固」一键筛选**：详情页轻听练栏增加 `待巩固` 筛选切换按钮；开启后列表仅展示 `mastery === 'learning'` 表达，且「连播」自动只播放当前可见的待巩固列表。
4. **全局搜索**：侧边栏顶部提供极简搜索框（支持按英文/目标语、中文情境、备选说法实时匹配），点击结果直达对应场景并高亮定位。
5. **外部语料批量导入**：首页模式切换或参考地图旁新增「导入语料」入口，粘贴美剧台词/播客/文章段落 → 园丁 Agent 批量提炼 3～6 条地道口语表达并建议归类场景 → 用户勾选、试听后一键批量入库。

### Step 2：多语言切换引擎（按语种独立分库）
1. **语种配置**：在设置页「外观与偏好」顶部增加「目标语种」选择（内置常用语种：英语 `en`、日语 `ja`、韩语 `ko`、西班牙语 `es`、法语 `fr`、德语 `de`，默认 `en`）。
2. **按语种完全分库**：
   - 桌面端：`en` 继续使用 `data/tree.json`（100% 兼容老用户数据），其他语种使用 `data/tree.<lang>.json`（防路径穿越白名单校验）；
   - Android 端：IndexedDB 按 `tree`（`en` 兼容键）与 `tree:<lang>` 隔离存储；
   - 切换语种后立即刷新整棵场景树、意图投影、推荐场景与当前视图，各语种互不污染。
3. **全链路语种自适应**：
   - 提示词：内容生成、逻辑拆解、外部语料导入、纯语音对练与复盘自动按当前目标语种调整（英语保留 CANCODE 英语口语底线与 6 维英汉思维差异标签；其他语种采用对应语种地道日常口语与母语对比提示，不强套英汉 6 标签）。
   - 语音通道：STT `language` 参数与 TTS 缓存键自动带上语种标识，避免跨语种串音。

### Step 3：Android 深度体验与 Release 自动化
1. **Android 熄屏后台连播**：接入原生 MediaSession / Foreground Service（或成熟 Capacitor 后台音频插件），确保手机熄屏或切后台时「连播 + 盲听」持续稳定播放，并在系统通知栏显示暂停/停止控制。
2. **Android 原生系统分享导出 JSON**：接入 `@capacitor/filesystem` + `@capacitor/share`，手机端点击「导出备份 JSON」时写入应用缓存目录并拉起 Android 系统分享面板（可直接发微信、存网盘或本地文件）。
3. **GitHub Actions 自动打包 Release APK**：新增 `.github/workflows/release-apk.yml`，推送 `v*` tag（或手动 `workflow_dispatch`）时自动执行 `npm test` → `npm run build` → `npx cap sync android` → Gradle 构建签名 Release APK（无签名密钥时降级构建 unsigned/debug 并明确标注）→ 自动发布到 GitHub Releases。

---

## 3. 技术方案（How）

### 3.1 架构与公共契约变更
- 严格遵守单向分层：`UI → api.ts (webApi / nativeApi) → 确定性服务 / 轻量 Agent → 本地存储`。
- 共享契约 `shared/types.ts`：
  - 新增 `TargetLanguageSchema = z.enum(['en', 'ja', 'ko', 'es', 'fr', 'de'])`，在 `AppSettingsSchema` 中新增 `targetLanguage: TargetLanguageSchema.default('en')`（向后兼容旧配置）。
  - 新增表达编辑请求体类型 `UpdateExpressionInputSchema`（`situation`、`primaryText`、`variants`）。
  - 语料提取结果类型 `ExtractCorpusResultSchema`（`suggestedParentName`、`suggestedScenarioName`、`drafts[]`）。
- 桌面端 Express（`server/routes/api.ts`）与安卓单机引擎（`src/mobile/native-runtime.ts`）**同步实现**所有新增接口：
  - `PATCH /api/tree/expressions/:id`（编辑表达）
  - `DELETE /api/tree/nodes/:id`（删除场景节点及子树）
  - `POST /api/gardener/extract-corpus`（外部语料批量提炼）

### 3.2 关键数据流
- **分库存储安全约束**：语言代码严格通过 `TargetLanguageSchema` 枚举白名单校验，杜绝任何路径穿越风险；老用户 `en` 数据无缝沿用 `data/tree.json` 与 IndexedDB `tree` 键，零迁移成本。
- **Android 后台连播**：在开始连播时启动原生音频前台服务保活，连播结束/手动停止时立即释放前台服务与 WakeLock，避免后台耗电。

---

## 4. 影响范围评估

| 维度 | 影响说明 |
|------|----------|
| **破坏性变更** | **无**。所有新字段均提供向后兼容默认值；英语数据沿用原文件名与 IndexedDB 键。 |
| **测试覆盖** | `tests/core-invariants.test.ts` 补齐：表达编辑、场景删除级联、多语种分库读写隔离单测；`tests/foundation-gate.test.ts` 持续绿灯。 |
| **文档同步** | 每阶段完成后同步更新对应 `docs/modules/*.md`、`docs/architecture.md`、`docs/progress.md`、`docs/changelog.md` 与 `docs/wishlist.md`。 |

---

## 5. 实施步骤（每步独立可验证）

1. **Step 1**：实现表达编辑、场景重命名/删除、待巩固筛选、全局搜索、外部语料批量导入（Web + Android 双端一致）→ 单测 + 构建 + APK 打包 + commit & push。
2. **Step 2**：实现多语言设置与按语种分库、提示词/TTS/STT/对练全链路语种适配 → 新增分库隔离单测 + 构建 + APK 打包 + commit & push。
3. **Step 3**：接入 Android 原生分享导出与熄屏后台连播、配置 GitHub Actions 自动发版 Release APK → 真机/构建验证 + 同步文档与 `AIthoughts.cn` 下载入口 + commit & push。

---

## 6. 风险与权衡

- **Android 熄屏后台连播权限与厂商杀后台**：Android 13/14+ 前台服务需要声明 `FOREGROUND_SERVICE` 与 `FOREGROUND_SERVICE_MEDIA_PLAYBACK` 权限及通知栏常驻；若用户关闭通知权限，部分国产 ROM 仍可能在熄屏数分钟后限制 WebView 定时器，需在实现时结合原生音频/WakeLock 降低断流概率。
- **Release APK 签名密钥**：签名 keystore（`.jks`）与密码严禁入库，须通过 GitHub Repository Secrets 注入；未配置 Secrets 前 workflow 默认产出未签名/调试验证包并在文档中给出配置步骤。
