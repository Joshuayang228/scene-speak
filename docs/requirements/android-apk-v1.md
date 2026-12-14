# 安卓单机版 APK（Capacitor + 纯本地离线引擎）需求文档

## 1. 需求背景（Why）

用户核心学习场景是出门通勤/碎片时间在安卓手机上随时听、随时开口练。此前 Web 版依赖电脑端本地 Express 服务（`localhost:3001`），离开家或电脑关机即无法使用，且局域网 HTTP 下浏览器会禁用麦克风权限。

## 2. 功能目标（What）

1. **纯单机运行，零依赖家里电脑**：安装 `.apk` 后在手机上独立运行，数据（场景树、配置）与 TTS 语音缓存持久化在手机本地 `IndexedDB`，地铁/飞行模式断网也能秒播已学表达。
2. **原生直连大模型与语音接口**：通过 Capacitor 原生 HTTP 通道（`CapacitorHttp`）直连 DeepSeek / OpenAI 兼容端点，绕过 WebView CORS 跨域限制，默认关闭 thinking 保证低延迟。
3. **原生开麦语音对练**：Capacitor 运行于 `https://localhost` 安全上下文，配合 `RECORD_AUDIO` 权限与 Android WebView `onPermissionRequest` 授权，原生支持纯语音录音对练。
4. **数据备份与迁移**：设置页提供极简「导出 JSON / 导入 JSON」能力，支持电脑与手机间迁移数据及防丢备份。
5. **电脑 Web 开发版零回归**：自动按 `Capacitor.isNativePlatform()` 分流，电脑端继续走 Express API 读写 `data/` JSON。

## 3. 技术方案（How）

- **外壳**：`@capacitor/core` + `@capacitor/android`（`appId: com.scenario.english`，`appName: 场景口语`，`androidScheme: 'https'`，`CapacitorHttp.enabled: true`）。
- **双端引擎分流（`src/services/api.ts`）**：
  - Web 端：继续走 `/api/*` REST 接口；
  - 原生端：走 `src/mobile/native-runtime.ts` + `src/mobile/local-store.ts`（`IndexedDB` 存 `tree`、`settings`、`audio` Blob）。
- **单一事实源复用**：移动端引擎直接复用 `shared/types.ts`、`shared/logic-tags.ts`、`data/scenario_map.json`、`server/prompts/baseline.ts`，避免契约分叉。
- **Android 权限与安全区**：
  - `AndroidManifest.xml` 声明 `INTERNET`、`RECORD_AUDIO`、`MODIFY_AUDIO_SETTINGS`；
  - `MainActivity.java` 注册 `WebChromeClient` 自动放行 WebView 麦克风采集请求并触发运行时权限申请；
  - `index.html` 启用 `viewport-fit=cover`，顶栏/侧栏适配 `env(safe-area-inset-top/bottom)`。

## 4. 影响范围评估

- **新增文件**：`capacitor.config.ts`、`src/mobile/local-store.ts`、`src/mobile/native-runtime.ts`、`android/` 目录（不入库构建产物）。
- **修改文件**：`package.json`、`index.html`、`src/services/api.ts`、`src/components/Modals.tsx`、`src/App.tsx`、`.gitignore`。
- **风险与权衡**：
  - 手机端直接保存用户填写的 API Key 在应用私有 `IndexedDB` 沙箱中（仅个人自用单机模式，不上传任何第三方服务器）；
  - 本机出 Debug APK 即可直接安装自用，后续如需正式签名 Release APK 可再补 keystore。

## 5. 实施步骤

1. 安装 Capacitor 依赖并落盘 `capacitor.config.ts`。
2. 实现 `src/mobile/local-store.ts`（IndexedDB 持久化 + JSON 导出导入）与 `src/mobile/native-runtime.ts`（完整业务、LLM、TTS、ASR）。
3. `src/services/api.ts` 按平台自动分流，设置页补「数据备份」行。
4. 初始化 `android/` 工程、配置麦克风权限与安全区，执行 `npm run build && npx cap sync android && gradlew assembleDebug` 产出 `.apk`。
5. 跑通 `npm run typecheck`、`npm test` 与 `.apk` 产物核验。
