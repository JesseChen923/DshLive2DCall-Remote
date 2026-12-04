# 贡献指南

欢迎 Issue / PR。这个项目的目标很小：**把 DSH 角色接到一个能视频通话的 Live2D 窗口上**，
所以优先接受「让它更稳、更简单、更好部署」的改动。

## 开发环境

- Node.js ≥ 20（Windows 10/11 优先；ASR 的 Windows SAPI 兜底只在 Windows 上可用）
- Electron（本地测试用）：能通过 `config.json` 的 `electronPath` / `VC_ELECTRON` / DSH 运行时找到即可

```bash
npm install
npm run check     # 提交前必须过
npm run host      # 只起本机插件（4123）
npm start         # 插件 + 窗口
```

## 约定

- **协议只增不改**：`docs/PROTOCOL.md` 是唯一契约；不兼容变更走 `/api/v2`。
- **不要把密钥写进代码或 `config.json`**：用 `DEEPSEEK_API_KEY` 或 DSH 凭据库。
- **不要把模型提交进仓库**：`models/` 已在 `.gitignore` 里，模型许可各不相同。
- `app/sample/` 是 Live2D SDK 的构建产物，尽量别手改；需要改渲染逻辑时先开 Issue 说明。
- 提交前跑 `npm run check`，并确保没有新增 `F:\`、`C:\` 这类绝对路径。

## 报 Bug 时请带上

- 操作系统 / Node 版本
- `npm run check` 的输出
- 插件启动日志（`npm run host` 的控制台输出）
- 如果是模型问题：`models/<名字>/` 的文件列表（不用传模型本身）
