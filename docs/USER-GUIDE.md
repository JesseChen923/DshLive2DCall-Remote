# 下载之后怎么用（面向使用者）

> 这份是给「拿到 ZIP、不想看源码」的人看的。开发者看 [README](../README.md)。

## 0. 先确认你要的是哪种用法

| 你想要 | 需要准备 | 大概耗时 |
|---|---|---|
| 桌面上一个会呼吸、会眨眼、跟着鼠标看的 Live2D 角色 | Node.js + Electron + 一个模型 | 10 分钟 |
| 上面这些，**再加上会聊天、有语音、有记忆** | 额外要 **DSH + SurfCore 插件** | 30 分钟 |
| 手机/另一台电脑也能接进来 | 上面任一 + 局域网 | 再 5 分钟 |

**它不是双击即用的 exe**。要么自己装 Node，要么用「便携版」（见第 6 节）。

---

## 1. 解压

把 ZIP 解压到**你有写权限**的目录，比如 `D:\Apps\DshLive2DCall`。

不要放在：

- `C:\Program Files`（要管理员权限，`.state` 写不进去）
- 只读的网盘同步目录
- 路径里带 `!` `&` 这类 shell 特殊字符的目录

## 2. 装 Node.js

到 <https://nodejs.org> 装 **20 或更高** 的 LTS。装完开一个新的终端验证：

```bash
node -v      # 应该打印 v20.x 或更高
```

## 3. 装依赖（只有 ws）

在本目录下：

```bash
npm install
```

只有 0.1 MB，一个包。**不需要** build 步骤。

## 4. 准备 Electron

三选一，按顺序找：

1. **机器上已有 DSH / SurfCore** → 什么都不用做，程序会自动复用它的 `runtime\electron-*`
2. **自己装一份**：`npm i -D electron`（约 100 MB，第一次慢）
3. **便携版**：把 `electron.exe` 和它同目录的 dll / `resources.pak` / `locales\` 一起放进
   `runtime\electron\`（看一眼 `scripts\pack-portable.ps1` 就明白要哪些）

## 5. 放模型

```
models\
  MyModel\
    MyModel.model3.json     ← 目录名必须和这个文件同名
    MyModel.moc3
    MyModel.physics3.json
    MyModel.2048\texture_00.png ...
```

- 模型要是 **Cubism 3/4/5** 导出的 `.model3.json` 包（Cubism 2 的 `model.json` 不行）
- 没有模型也能启动，只是显示一块提示，文字/语音仍然可用
- 模型许可通常禁止二次分发：**别把别人的模型传给别人**

## 6. 启动

```bash
npm start
```

或者双击 **`start.cmd`**（它只找 PATH 里的 node）。

窗口出现 = 成功。第一次可能会被 Windows 防火墙问一句（只在开远程时才需要放行）。

## 7. 接上 DSH（想要对话/语音才需要）

1. 装 **DeepSeek Harness**，启用 **SurfCore** 插件（人设、记忆、语音都在它那边）
2. 确认这个文件存在：`%USERPROFILE%\.dsh\surfcore\pet\host.json`
3. 启动窗口 → 右上角 ⚙ → 点 **「读取本机令牌」** → 状态变成「已连接 · 角色名」
4. 语音合成需要 DeepSeek API Key，二选一：
   - 设环境变量 `DEEPSEEK_API_KEY=sk-...`
   - 或让 DSH 的 `~/.dsh/.credentials.yaml` 里已经有这个 key
5. 按住 🎙 说话（松开结束）；也可以直接打字

## 8. 手机 / 另一台电脑接进来（可选）

主机侧把 `config.json` 改成：

```json
{ "lan": true }
```

然后：

```bash
npm run host     # 起插件（保持这个窗口开着）
npm run pair     # 打印 6 位配对码 + 地址
```

对方设备浏览器打开 `http://<主机IP>:4123/remote/`，填地址 + 配对码。

- 防火墙要放行 **4123**（仅「专用网络」）
- **只建议在自家局域网**用；跨公网请套 TLS 反代或走 VPN，别把端口直接暴露
- 手机端是文字 + 语音，不渲染 Live2D

---

## 排错对照表

| 现象 | 原因 | 处理 |
|---|---|---|
| 双击 `start.cmd` 闪一下就没了 | 没装 Node | 装 Node 20+，或在终端里跑 `npm start` 看报错 |
| `Cannot find module 'ws'` | 没跑 `npm install` | `npm install` |
| 报 `spawn electron ENOENT` | 找不到 Electron | 见第 4 节，`npm i -D electron` |
| 窗口里一直「连接中…」/「连接失败」 | 本机插件没起 | 先 `npm run host`，再启动窗口；或 `npm start` 会自动带 |
| 提示「token 不对」 | 端口上跑着另一份插件 | 关掉另一份，或在 ⚙ 点「读取本机令牌」 |
| 模型加载超时 / 白屏 | 目录名 ≠ JSON 名，或 moc3 版本太新 | 改名对齐；或换 Cubism 5 导出的模型 |
| 有文字没语音 | 没有 Key，或 SurfCore 语音开关没开 | 设 `DEEPSEEK_API_KEY`；看 DSH 语音设置 |
| 说话没声音但嘴在动 | 音频输出设备选错 / 系统静音 | 检查系统默认播放设备 |
| 画面很卡 | 4096 贴图 + 摄像头同开 | 换 2048 贴图，关摄像头 |
| 手机打不开 `/remote/` | 防火墙 / 不在同一网段 / `lan` 还是 false | 放行 4123，确认 `lan: true` 后重启 |

## 卸载 / 更新

- 卸载：删掉整个目录即可（状态只在 `%USERPROFILE%\.dsh\live2d-call\` 和目录内 `.state\`）
- 更新：用新版覆盖，保留 `models\`、`config.json`、`.state\`
