# 踩坑记录

> 开发/执行过程中遇到的坑和解决方案。避免重复踩坑。

## 格式

```
## 坑的标题（简短描述问题）

**问题**：具体发生了什么
**原因**：为什么会这样
**解决**：怎么解决的
```

---

## 踩坑记录

<!-- 踩第一个坑时开始填 -->

### 2026-12-13 DeepSeek TTS 流式 WAV 头部 0xFFFFFFFF 导致浏览器静音
- **现象**：DeepSeek `/v1/tools/tts` 返回 `audio/wav` 保存到本地后，浏览器 `<audio>` 请求 `206` 但无法正常解码出声。
- **根因**：DeepSeek 边合成边流式返回 WAV，RIFF chunk size（字节 4..7）和 `data` chunk size（字节 40..43）均写入占位值 `0xFFFFFFFF`，Chromium 静态播放时会解析异常。
- **解法**：在 `server/services/tts-service.ts` 增加 `patchStreamingWavHeader`，落盘前按实际字节长度回填 RIFF 与 `data` chunk 大小，并补单测防回流。

### 2026-12-14 Android CapacitorHttp 拦截 `fetch()` 默认按文本解码破坏二进制 TTS 音频
- **现象**：Android APK 端点击播放音频弹出「音频播放失败」。
- **根因**：开启 `CapacitorHttp.enabled = true` 后，全局 `fetch()` 被原生层拦截，默认 `responseType` 为 `TEXT`，Android `HttpRequestHandler.readData()` 用 `readStreamAsString()` 按 UTF-8 解码二进制 WAV/MP3 流，导致非法 UTF-8 字节被替换损坏，`<audio>` 无法解码。
- **解法**：在 `src/mobile/native-runtime.ts` 的 `synthesizeSpeech` 中改用 `CapacitorHttp.post(..., responseType: 'arraybuffer')` 走原生 `readStreamAsBase64()` 无损通道，前端 `base64ToUint8Array()` 还原后再修补 WAV 头，并将音频缓存键升级为 `v3|` 跳过旧损坏缓存。
