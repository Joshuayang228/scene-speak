# SceneSpeak（场景口语成长系统）

一个**纯本地优先、以真实物理场景驱动的个人口语与听力成长系统**（当前内置英语实战体系，核心架构与方法论可扩展至其他外语）。

面向具备一定阅读基础、但受限于“脑内翻译反射”导致听说薄弱的学习者，通过 **「真实场景 → 整句地道表达 → 顺向拆块逻辑 → 纯语音实战」** 让口语能力像个人知识库一样清晰生长，明确知道自己“会什么、边界在哪”。

## 界面预览

### 首页与智能场景推荐
![SceneSpeak 首页](docs/assets/home.png)

### 场景表达卡片与参考地图
| 场景详情（连播 / 倍速 / 盲听 / 语音对练） | 参考地图（CEFR 4 大生活域） |
| --- | --- |
| ![场景详情](docs/assets/detail.png) | ![参考地图](docs/assets/map.png) |

### 移动端单机 APK（顺向意群拆块与表达逻辑）
<img src="docs/assets/mobile-detail.jpg" alt="Android 手机端展开表达逻辑与其他说法" width="360" />

## 核心理念

- **去翻译反射，声音与整句优先**：不提供整句优美中文意译，对练纯语音开口不留打字退路；每条表达坚持 **1 首选（管说）+ 1~2 备选（管听）**。
- **单一数据源 + 双视角投影**：唯一主目录是 2~3 层扁平物理场景树；「按意图」视图基于 **CEFR *Threshold 1990*** 6 大交际功能从表达属性动态统计投影，零双重维护。
- **顺向意群拆块 + 6 维对比思维差异**：每条表达提供按母语说话顺序切分的顺向意群与一句大白话点破，仅在确有跨语言思维差异时稀疏标注固定差异标签。
- **确定性 API 与专职轻量 Agent 分离**：配音缓存、目录增删改查、双视角投影、掌握状态切换全部走确定性代码；仅内容生成、目录整理建议与纯语音情景对练走轻量 Agent。
- **双端本地运行**：支持电脑端 Web（Vite + 本地 Express + 开放 JSON）以及离线可用的 **Android 单机 APK**（Capacitor + IndexedDB + 原生 HTTP），零云端账号绑定，数据完全归个人所有。

## 技术栈

- **前端**：React 19 + TypeScript + Vite + Tailwind CSS v4 + Zustand
- **电脑端本地服务**：Express + Zod + 开放本地 JSON 存储（`data/tree.json`、`data/audio/`）
- **移动端单机打包**：Capacitor Android + IndexedDB（离线数据与音频缓存）+ `CapacitorHttp`
- **模型接入**：兼容 DeepSeek / OpenAI / Gemini / Anthropic / 本地兼容接口，支持在应用「设置」中可视化配置 LLM / TTS / STT，严禁密钥入库。

## 快速开始

### 1. 安装依赖

```bash
npm install
```

### 2. 电脑端开发运行

```bash
npm run dev
```

启动后访问 `http://localhost:5173`，在左下角「设置」中填入大模型 API Key（如 DeepSeek / OpenAI 兼容接口）即可使用。

### 3. 运行测试与构建

```bash
npm test
npm run build
```

### 4. 打包 Android 单机 APK

需本机已配置 JDK 21 与 Android SDK：

```bash
npm run build
npx cap sync android
cd android && ./gradlew assembleDebug
```

生成的安装包位于 `android/app/build/outputs/apk/debug/app-debug.apk`。

## 文档导航

- [产品模块总图](docs/modules/product-module-map.md)
- [技术架构与数据流](docs/architecture.md)
- [质量门禁与测试策略](docs/quality.md)
- [开发进度账本](docs/progress.md)
- [版本变更日志](docs/changelog.md)

## License

[MIT](./LICENSE)
