# 接口协议 v1

> 窗口（`app/` + `electron/`）和本机插件（`host/`）之间唯一的契约。
> 改协议先改这份文档；**v1 期间只增字段**，不兼容变更走 `/api/v2`。

## 1. 拓扑

```
通话窗（Electron）  ──HTTP/WS 127.0.0.1:4123──►  本机插件
Live2D / 摄像头 / 麦克风                         鉴权 / 会话 / ASR / TTS 代理
                                                      │ 回环 HTTP + 桌宠令牌
                                                      ▼
                                          SurfCore pet-api（人设/记忆/TTS）
```

- 插件默认只监听回环；`lan: true`（或 `--lan`）监听 `0.0.0.0`，但**仍然强制令牌**。
- 人设、记忆、TTS 全由 SurfCore 提供，插件不重复实现，也不直连模型。

## 2. 鉴权与配对

启动时插件生成/读取 `~/.dsh/live2d-call/host.json`（权限不足时退回项目 `.state/host.json`）：

```json
{ "version": 1, "token": "<64 hex>", "createdAt": 1794900000000, "lan": false }
```

- 所有 HTTP 请求带 `Authorization: Bearer <token>`（也接受 `?token=`，供 `<audio>` 用）。
- WebSocket 用 `?token=`；首帧应为 `{"type":"hello","protocol":1}`。
- token 错误 → HTTP 401 / WS 401；协议不符 → 关闭。
- **客户端不直连 SurfCore**：桌宠令牌只在插件进程内使用。

## 3. HTTP

统一 JSON；错误一律 `{"ok":false,"code":"<machine_code>","error":"<人话>"}`。

| 方法 | 路径 | 请求 | 成功响应 |
|---|---|---|---|
| GET | `/api/hello` | — | `{ok, app:"live2d-call", protocol:1, version, character:{name,id}, voice, tts, capabilities:{asr,tts,vision,lan}}` |
| GET | `/api/status` | — | `{ok, online, ...SurfCore status}`（离线时 `online:false` + `lastError`） |
| GET | `/api/history?limit=60` | — | `{ok, messages:[{id, role, text, at, audio?:{key,url}}]}` |
| POST | `/api/chat` | `{text, modality:"text"\|"voice", tts?:bool, apiKey?}` | `{ok, reply:{id,text,at,audio?:{key,url}}, voice, latencyMs}` |
| POST | `/api/asr` | 原始 WAV（16 kHz/16 bit/单声道，≤15 s / 8 MB） | `{ok, text, engine, ms}` |
| GET | `/api/audio/<key>.wav` | — | `audio/wav`（插件代取，令牌不进前端） |
| GET | `/api/events?since=<cursor>` | — | `{ok, events:[...], cursor}`（长轮询 25 s，主动搭话） |

`code`：`bad_request` `unauthorized` `pet_offline` `pet_error` `asr_unavailable` `asr_failed`
`voice_disabled` `rate_limited` `internal`。

限流：`chat` 单客户端 ≥ 1.5 s 间隔；`asr` 同时只允许 1 个；超限 429。

## 4. WebSocket

同一端口 `/ws?token=`。文本帧，UTF-8 JSON。

客户端 → 服务端：

```ts
{ type:"hello", protocol:1, client:{name,version,platform} }
{ type:"chat", id:"c1", text:"...", modality:"text"|"voice", tts?:bool, apiKey?:string }
{ type:"ping", at:number }
```

服务端 → 客户端：

```ts
{ type:"ready", protocol:1 }
{ type:"reply", id:"c1", text:"...", audio:{url,key}|null, latencyMs }
{ type:"error", id?:"c1", code, error }
{ type:"pong", at }
```

- 一个 `chat` 至多一个 `reply`（同 `id`）；失败发 `error` 且带同 `id`。
- 心跳：客户端 20 s 一次 `ping`，60 s 无 `pong` 视为断线并指数退避重连（1→2→5→10→30 s）。
- 重连后不重放历史，客户端用 `/api/history` 补齐。

## 5. 音频约定

- 采集：`getUserMedia({audio:{channelCount:1,sampleRate:16000,echoCancellation:true,noiseSuppression:true}})`。
- 编码：`AudioWorklet` 收 PCM → 重采样 16k → 16 bit 小端 WAV（44 字节头）→ `POST /api/asr`。
- 播放：`<audio>` 播 `/api/audio/<key>.wav`，同时 `AnalyserNode` 取能量驱动口型。
- 打断：用户开口（VAD 能量 > 阈值 300 ms）→ 立即 `audio.pause()` 并把嘴归零。

## 6. 远程（P4）

| 方法 | 路径 | 鉴权 | 说明 |
|---|---|---|---|
| POST | `/remote/pair` | 本机令牌 | 生成 6 位配对码 `{code,url,expiresAt}`（5 分钟、一次有效） |
| POST | `/remote/claim` | 配对码 | `{code,pub,name}` → `{deviceId,token,serverPub}` |
| GET | `/remote/devices` | 本机令牌 | 已配对设备 |
| POST | `/remote/revoke` | 本机令牌 | `{deviceId}` 吊销 |
| GET | `/remote/` | 公开 | 远程客户端页面 |
| WS | `/remote/ws?device=&token=` | 设备令牌 | E2EE 帧 `{iv,ct}` |

## 7. 视觉边界（明确不做）

- 摄像头画面只在本地渲染，默认不上传、不送模型。
- `capabilities.vision=false`；以后若开，走新字段 `frame`（base64 JPEG，单帧 ≤128 KB，≤1 帧/5 s），不改现有字段。

## 8. 兼容

- `protocol:1` 期间只增字段；客户端必须忽略未知字段。
- `/api/hello` 的 `protocol` 是唯一硬门槛。
