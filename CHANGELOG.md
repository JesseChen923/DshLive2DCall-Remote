# 变更记录

## 0.2.1

- 默认改用硬件 GPU 渲染（SwiftShader 之前把帧率压到 ~6 fps）；`VC_SOFT=1` 或 `启动-软件渲染.cmd`
  才强制软件渲染，供远程桌面/无显卡环境使用。
- 画布分辨率补偿：取景放大 1.72×/2.35× 时同步抬高 `devicePixelRatio`，解决模型放大后发糊。
- 新增 `启动-软件渲染.cmd`（Windows 双击入口，自动找 Node）。

## 0.2.0

- 新增 `docs/USER-GUIDE.md`（下载后三步走 + 排错表）与 `scripts/pack-portable.ps1`（一键便携打包：runtime\ + node_modules + models 可整包拷走）。
- **仓库可开源**：移除随包第三方模型、`node_modules`、运行时、本机状态与打包产物。
- 模型外置为 `models/<名字>/<名字>.model3.json`（目录名必须与 JSON 同名，官方示例按目录名取）；
  启动时扫描并自动选第一个，也可在设置里手填。
- 新增本地 `/api/models` 与「没有模型」提示层：没有模型也能正常文字/语音通话。
- 状态目录 `~/.dsh/video-call` → `~/.dsh/live2d-call`；独立运行优先写用户目录，
  权限不足再退回项目 `.state/`。
- 去掉硬编码路径（`D:\dsh-home`、盘符扫描）与 `config.json` 的 `apiKey` 字段；
  密钥只从 `DEEPSEEK_API_KEY` 或 DSH 凭据库读取。
- 新增 `npm run check`（语法 / JSON / 必需文件 / 密钥残留）与 GitHub Actions。
- 文档重写：协议、远程、语音、模型、DSH 插件。

## 0.1.0（原型）

- Electron 通话窗 + Live2D（官方 Cubism 5 SDK）+ 摄像头画中画 + 按住说话。
- 本机插件桥接 SurfCore pet-api（人设 / 记忆 / TTS），DeepSeek ASR，Windows 离线识别兜底。
- 局域网远程：6 位配对码 + ECDH/HKDF/AES-256-GCM 端到端加密，浏览器也能接。
