# 语音：TTS / ASR

## 链路

```
麦克风（16k/16bit/mono WAV）
  └─ POST /api/asr ──► DeepSeek ASR ──失败──► Windows SAPI（zh-CN，离线）
文字回复
  └─ TTS ──► wss://api.deepseek.com/v1/tools/tts（PCM 24k） ──► 拼 WAV ──► 播放 + 口型
```

## TTS

- 端点：`wss://api.deepseek.com/v1/tools/tts?voice_id=stella&format=pcm`
- 可选音色：`stella`、`tide`（环境变量 `DEEPSEEK_TTS_VOICE` 改默认）
- 流程：连上 → 发 `{"event":"text","text":...}` → 发 `{"event":"finish_text"}` →
  收二进制 PCM 帧 → 收到 `{"event":"finish","code":"success"}` 后拼成 24k/16bit/单声道 WAV
- 超时 60 s；缓存由窗口侧按文本哈希做（`~/.dsh/live2d-call/audio/`）

> 插件只做「文本 → WAV」。放不放、什么时候放、口型怎么动，是窗口侧的事。

## ASR

**首选：DeepSeek**

- `POST https://api.deepseek.com/v1/tools/asr`，multipart 上传 `speech.wav`
- 要求 16 kHz / 16 bit / 单声道；返回 `{text}`

**兜底：Windows SAPI**

- 调 `host/asr.ps1` → `System.Speech` 的 `zh-CN` 识别器，完全离线、零费用
- 精度一般，只适合 ≤15 秒的短句；非 Windows 平台不可用

## Key 从哪来

```
DEEPSEEK_API_KEY 环境变量
  → ~/.dsh/.credentials.yaml 里的 DEEPSEEK_API_KEY
  → 窗口「设置」里临时填（只存本机 localStorage，随请求发给本机插件）
```

`config.json` **不再**接受 `apiKey` 字段（避免把密钥提交进仓库）。

## 打断

用户开口时（VAD 能量超阈值持续 300 ms）立即暂停播放并把嘴归零；
同一时刻只有一处出声：对话框可见时由对话框播，否则由气泡/窗口播。

## 排查

| 现象 | 先看 |
|---|---|
| 只有文字没有语音 | `GET /api/hello` 的 `capabilities.tts`；Key 是否存在 |
| 502 / `voice_disabled` | SurfCore 语音总闸或 TTS 开关没开 |
| 识别一直超时 | 是否 Windows；`host/asr.ps1` 能否单独跑；录音是否过短（<1000 字节） |
| 嘴型不动 | 是否真的在播 `<audio>`；`AnalyserNode` 是否接到同一个 AudioContext |
