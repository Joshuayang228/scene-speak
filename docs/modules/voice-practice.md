# 音频磨耳朵与纯语音对练（voice-practice）

## 一句话

用确定性 TTS 缓存实现按场景/意图的连播与盲听磨耳朵，并用专职陪练 Agent 提供**纯语音开口、无打字退路**的短情景口语实战，彻底打通声音—场景直觉通道。

## 边界

**做**：
- **确定性配音与缓存**：直接调用 TTS API 为每条表达（含首选与备选）生成自然语速音频并缓存在本地，支持常速/慢速切换，绝不绕道 Agent。
- **自主复习磨耳朵**：支持对任意场景分支、意图分组或「待巩固」筛选列表一键连播音频；提供**盲听模式**（隐藏英文文本，只播声音，逼大脑直接联想画面，点击再揭示）。
- **纯语音情景对练**：围绕用户选中的场景分支或意图，由专职陪练 Agent 发起 3～5 轮短对话（支持故意换相似场景考察跨分支直接触达）。
- **纯语音输入**：对练界面仅支持按住/点击说话（STT 转写后交给陪练 Agent，回复自动 TTS 播报），不提供打字输入框。
- **卡壳沉淀**：对话结束后，陪练 Agent 总结用户表达卡壳或不够地道的地方，用户可一键交给园丁 Agent 提炼并收入个人场景树。

**不做**：
- 不提供对练打字输入框（暂缓至未来练写作时，已记入 `docs/wishlist.md`）。
- 配音与音频播放绝不走 Agent。
- 陪练 Agent 不直接修改场景树结构（只输出对话与卡壳摘要）。

## 短 Why

用户阅读能力强但听力与口语受困于“逐词中译英”。盲听连播用声音直接锚定场景画面，纯语音对练切断打字和文字翻译的拐杖，强制大脑在线性时间压力下直接调用整句表达，并用跨场景对话帮助大脑自然长出直接触达的高速通路。

## 主入口

| 类型 | 位置 |
|------|------|
| UI | `src/App.tsx`（全局 `0.8x/1x/1.5x` 播速、盲听、带高亮与 1.8s 盲听停顿的连播）、`src/components/VoiceCoachModal.tsx`（纯语音情景对练，无打字框） |
| API / IPC | `server/routes/api.ts`（`POST /api/tts`、`POST /api/stt`、`POST /api/coach/reply`、`POST /api/coach/summarize`） |
| 服务与缓存 | `server/services/tts-service.ts`、`server/services/stt-service.ts`、`server/agents/coach-agent.ts`、`data/audio/` |

## 依赖

- **依赖**：`scenario-intent-tree`、`expression-card`、DeepSeek `/v1/tools/tts` & `/v1/tools/asr`（及 OpenAI 兼容音频 API）、`server/agents/coach-agent.ts`
- **被依赖**：`expression-card`（播放与试听）

## 不变量

- TTS 合成走确定性 API + 本地文件缓存，同一句文本命中缓存时不得重复请求外部 API；流式 WAV 头部 `0xFFFFFFFF` 必须在落盘前经 `patchStreamingWavHeader` 修正。
- 对练界面严格纯语音交互，不渲染打字输入框；前端录音统一经 `blobToPcm16Wav` 转为 16kHz 单声道 16-bit PCM WAV 上传。
- 陪练 Agent 无树写入权限，任何卡壳表达入树必须经用户确认后走标准收录流。

## 必读文件

- `server/services/tts-service.ts`
- `server/services/stt-service.ts`
- `server/agents/coach-agent.ts`
- `src/components/VoiceCoachModal.tsx`
- `tests/core-invariants.test.ts`

## 必测点

- 首次播放某表达时生成并缓存音频，第二次播放直接命中本地缓存（已通过真机联调验证）。
- 流式 WAV 头部 `0xFFFFFFFF` 自动修正为实际字节长度（已覆盖 `tests/core-invariants.test.ts`）。
- 盲听模式下默认隐藏英文文本，点击后才显示；连播时高亮当前卡片且句间停顿 1.8s。

## 现状 / 缺口

**现状**：DeepSeek 官方 TTS（`stella`/`tide`）与 ASR 已全量打通并实测出声；全局三档播速、盲听连播高亮与纯语音对练界面均已上线。  
**缺口**：纯语音对练在移动端麦克风权限与弱网超时降级体验待进一步真机实测。
