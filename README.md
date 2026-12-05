# DshLive2DCall-Remote

> 把 [DeepSeek Harness](https://github.com/deepseek-ai)（DSH）里的角色，接成一个**能视频通话的 Live2D 窗口**：
> 透明置顶的窗口里是你的角色，镜头里有你自己，说话有口型、有语音、有记忆。

```
┌──────────────────────────┐        HTTP + WebSocket         ┌───────────────────────────┐
│ 通话窗（Electron）        │  ws://127.0.0.1:4123/ws?token=  │ 本机插件（host/）          │
│ Live2D / 摄像头 / 麦克风   │ ──────────────────────────────► │ 鉴权 / 会话 / ASR / TTS 代理│
│ 字幕 / 通话记录 / 设置     │ ◄────────────────────────────── │                           │
└──────────────────────────┘                                 └─────────────┬─────────────┘
                                                                          │ 回环 HTTP + 桌宠令牌
                                                                          ▼
                                                           SurfCore pet-api（人设 / 记忆 / TTS）
                                                           DeepSeek LLM / TTS / ASR
```

- **角色不是写死的**：人设、衰减记忆、语音音色都由 DSH 的 SurfCore 插件提供，换角色只换卡。
- **令牌不外泄**：桌宠令牌只活在插件进程里，窗口和浏览器都拿不到。
- **远程可用**：另一台电脑跑同一个程序当客户端，或手机直接开浏览器进 `/remote/`。

## 它是什么 / 不是什么

| 是 | 不是 |
|---|---|
| 一个 Live2D 通话壳，把 DSH 角色接到摄像头 + 麦克风 | 通用 VTuber 软件（不做推流、不做 OBS 集成） |
| 渲染用 Live2D **官方 Cubism 5 SDK**（遮罩/混合按官方实现） | 不是 Live2D 模型编辑器，也不自带模型 |
| 对话/记忆/音色全部复用 DSH | 不自带 LLM，不替你管 API Key |

## 功能

- Live2D 模型渲染（Cubism 5，官方 SDK 5-r.4），三种取景：半身 / 全身 / 头肩
- 口型同步：播放语音时用 `AnalyserNode` 取能量驱动 `ParamMouthOpenY`
- 鼠标跟随（全屏也跟）：头部 / 视线朝光标方向
- 按住说话：16k 单声道 WAV → DeepSeek ASR；失败退回 Windows 离线识别（SAPI, zh-CN）
- 语音回复：DeepSeek TTS（`stella` / `tide`），文字同时上字幕
- 本地摄像头画中画（只在本机渲染，不上传、不送模型）
- 通话记录抽屉、无边框窗口、F11 全屏、F12 DevTools
- 局域网远程：6 位配对码 + ECDH/HKDF/AES-256-GCM 端到端加密；浏览器 / 另一台电脑都能接

## 下载后怎么用

第一次用、只想把它跑起来：看 [docs/USER-GUIDE.md](docs/USER-GUIDE.md)（解压 → 装 Node → 放模型 → 启动 → 排错表）。

## 快速开始

需要 **Node.js ≥ 20**，以及一个可用的 **Electron**（见下）。

```bash
git clone https://github.com/<you>/DshLive2DCall-Remote.git
cd DshLive2DCall-Remote
npm install

# 1) 放一个模型（见「模型」一节）
#    models/MyModel/MyModel.model3.json + moc3 + 贴图 + motion3/physics3

# 2) 起插件 + 窗口
npm start
```

第一次启动：窗口右上角 ⚙ → 如果本机有 SurfCore，点「读取本机令牌」；没有就保持默认，
先只验证 Live2D 和本地交互。

只想起插件（不开窗口）：`npm run host`，然后浏览器打开 <http://127.0.0.1:4123/pair> 看令牌。

### Electron 从哪来

按顺序找：

1. `config.json` 的 `electronPath`
2. 环境变量 `VC_ELECTRON`
3. `runtime/electron/electron.exe`（便携打包用）
4. `node_modules/electron/dist/electron.exe`
5. DSH / SurfCore 自带的 `runtime/electron-*`

也可以 `npm i -D electron` 自己装一份。项目不把 Electron 打进仓库。

## 配置

复制 `config.example.json` 为 `config.json`（已在 `.gitignore`）：

| 字段 | 默认 | 说明 |
|---|---|---|
| `port` | `4123` | 本机插件端口。窗口固定连这个端口 |
| `lan` | `false` | `true` = 监听 `0.0.0.0`，允许局域网接入（仍强制令牌） |
| `mode` | `local` | `remote` = 本机只当客户端，不起插件 |
| `dshHome` | 空 | DSH 家目录；留空按 `DSH_HOME` → `~/.dsh` |
| `electronPath` | 空 | 指定 Electron 可执行文件 |
| `nodePath` | 空 | 指定 Node（自建启动器用） |

运行时状态都落在 `~/.dsh/live2d-call/`：

- `host.json` — 本机令牌（权限不够时退回项目 `.state/host.json`）
- `audio/` — 语音缓存
- `remote.json` — 远程配对的设备与私钥

**不要**把 `config.json` / `.state/` 提交到仓库。

## 接 DSH / SurfCore

插件启动时读 `~/.dsh/surfcore/pet/host.json` 发现 SurfCore（端口随 DSH 重启漂移，所以每次调用前按 mtime 重读），
然后用桌宠令牌走：

| 用途 | 接口 |
|---|---|
| 角色 / 语音状态 | `GET /status` |
| 对话（写衰减记忆） | `POST /chat` |
| 历史 | `GET /history?limit=` |
| 主动搭话 | `GET /events?since=` |
| 语音文件 | `GET /audio/<key>.wav` |

所以：**要有人设和记忆，必须装 DSH + SurfCore 插件**；只想要一个会动的 Live2D 窗口，不装也能跑。

## 模型

目录约定（官方示例按目录名取 JSON，所以必须同名）：

```
models/
  MyModel/
    MyModel.model3.json   ← 名字必须等于目录名
    MyModel.moc3
    MyModel.physics3.json
    MyModel.2048/texture_00.png ...
```

- 启动时扫描 `models/*/`，自动用第一个；设置里可以手填 `/models/<dir>/<dir>.model3.json`。
- 没有模型时会显示提示层，**文字/语音通话仍然可用**。
- 纹理建议 ≤ 2048：4096 的贴图在核显上又慢又吃显存。
- 模型许可各不相同（常见「禁止二次分发」）：**不要把别人的模型提交到仓库**。
  `models/` 已在 `.gitignore` 里。

## 远程（手机 / 另一台电脑）

```bash
# 主机：config.json 设 "lan": true，然后
npm run host
npm run pair          # 打印 6 位配对码 + 远程页地址
```

1. 防火墙放行 4123（专用网络）；
2. 对方打开 `http://<主机IP>:4123/remote/`，填地址 + 配对码；
3. 配对成功后所有帧端到端加密，会话共用主机那边的人设与记忆。

细节（含「另一台电脑跑完整窗口当客户端」）见 [docs/REMOTE.md](docs/REMOTE.md)。

## 语音

- **TTS**：`wss://api.deepseek.com/v1/tools/tts`，音色 `stella` / `tide`，24k PCM 拼 WAV。
- **ASR**：`POST https://api.deepseek.com/v1/tools/asr`（16k/16bit/单声道 WAV）；
  没 Key 或失败时退回 Windows SAPI 离线识别（只适合短句）。
- Key 来源：`DEEPSEEK_API_KEY` → `~/.dsh/.credentials.yaml` 的 `DEEPSEEK_API_KEY`。
  也可以在设置里临时填（只存在本机 localStorage，随请求发给本机插件）。

## 安全

- 默认只听 `127.0.0.1`；开 `lan` 也强制令牌。
- 远程页是明文 HTTP + 加密帧：**只建议可信局域网**，跨公网请套 TLS 反代或 VPN。
- 详见 [SECURITY.md](SECURITY.md)。

## 画面与性能

- **默认走硬件 GPU**。强制 SwiftShader 会把 Live2D 压到 ~6 fps，模型放大后更糊。
- 显卡不可用 / 远程桌面：用 `启动-软件渲染.cmd`，或设 `VC_SOFT=1` 再启动，才会走 SwiftShader。
- **清晰度**：取景靠 CSS 把画布放大 1.72×（半身）/ 2.35×（特写）。渲染页会把 `devicePixelRatio`
  按同样倍率抬高，让画布按放大后的分辨率渲染，避免“小图拉大”的发糊问题。
## 已知限制

- 渲染只走 Cubism 5 SDK；Cubism 2/3/4 的老模型需要换 SDK 或先升级。
- 没有做 WebRTC / P2P：远程走 WebSocket 中继，要求主机可达。
- 摄像头画面只本地预览，没有「让模型看见你」的视觉链路。
- ASR 的 Windows 兜底仅 Windows；其他平台必须配 DeepSeek Key。
- 无沙箱的 Chromium 参数（`--no-sandbox` / SwiftShader）是为了在核显/受限环境里也能跑 WebGL。

## 目录

```
app/                 窗口页面（Live2D 舞台、字幕、摄像头、设置、远程客户端）
app/sample/          Live2D 官方 Cubism 5 SDK 示例（构建产物，见 NOTICE.md）
electron/            主进程：无边框窗口、静态服务、全局光标、截图自检
host/                本机插件：鉴权、SurfCore 代理、ASR/TTS、远程加密
host/lib/            pet.mjs / tts.mjs / asr.mjs / remote.mjs / env.mjs
models/              模型（不随仓库分发）
scripts/             start / host / pair / shot / check
docs/                PROTOCOL / REMOTE / VOICE / MODEL / USER-GUIDE / DSH-PLUGIN
```

## 许可

- 本仓库自有代码：**MIT**（见 `LICENSE`）。
- `app/sample/` 里的 Live2D Cubism 组件：Live2D 自家许可（Core 为 Proprietary，允许再分发；
  Framework/示例为 Open Software License）。详见 [NOTICE.md](NOTICE.md)。
- 模型：不在仓库里，许可归模型作者。

## 致谢

- [Live2D Cubism SDK for Web](https://www.live2d.com/sdk/cubism/) — 渲染
- [DeepSeek](https://www.deepseek.com/) — LLM / TTS / ASR
- [ws](https://github.com/websockets/ws) — WebSocket
