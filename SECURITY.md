# 安全说明

## 你会接触到哪些凭据

| 凭据 | 位置 | 谁能看到 |
|---|---|---|
| 本机插件令牌（64 hex） | `~/.dsh/live2d-call/host.json`（或项目 `.state/host.json`） | 本机程序；**不**下发到浏览器 |
| SurfCore 桌宠令牌 | `~/.dsh/surfcore/pet/host.json` | 只在插件进程内使用 |
| DeepSeek API Key | `DEEPSEEK_API_KEY` 或 `~/.dsh/.credentials.yaml` | 插件进程 |
| 远程设备密钥 | `.state/remote.json` + 设备端 `remote-client.json` | 各自本机 |

这些文件都已在 `.gitignore` 里。**不要提交、不要截图、不要发到聊天里。**

## 网络暴露面

- 默认只监听 `127.0.0.1`。
- `lan: true` 或 `--lan` 时监听 `0.0.0.0`，但**所有接口仍然要求令牌**；配对页 `/` 和 `/remote/`
  是公开入口（配对码本身就是一次性凭据）。
- 远程帧是端到端加密（ECDH P-256 → HKDF-SHA256 → AES-256-GCM），但**页面本身走明文 HTTP**。
  只建议在可信局域网使用；跨公网请套 TLS 反代（Caddy/Nginx）或走 VPN/WireGuard。
- 不要把 4123 直接暴露到公网。

## 已实现的三条防线

1. 本机令牌不进前端：浏览器只拿配对后的一次性设备令牌。
2. 语音文件按 key 代取，前端看不到 SurfCore 令牌。
3. 远程设备可单独吊销（`POST /remote/revoke`），配对码 5 分钟、一次有效。

## 报告漏洞

请开一个**不带利用细节**的 Issue 说明影响面，或直接联系维护者；修好后再公开细节。
