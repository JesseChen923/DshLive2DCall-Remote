# 第三方组件与许可

本仓库的**自有代码**采用 MIT（见 `LICENSE`）。下面这些组件不属于 MIT，按各自的许可使用：

## 1. Live2D Cubism Core（`app/sample/live2dcubismcore.min.js`）

- 版权：Live2D Inc.
- 许可：[Live2D Proprietary Software License Agreement](https://www.live2d.com/eula/live2d-proprietary-software-license-agreement_en.html)
- 再分发：Cubism SDK for Web 的 `Core/RedistributableFiles.txt` 明确列出
  `live2dcubismcore.js` / `live2dcubismcore.min.js` 允许再分发，本仓库据此附带该文件。
- 修改：未修改。

## 2. Live2D Cubism SDK for Web 的示例/Framework 构建产物（`app/sample/demo.js`）

- 来源：Live2D Cubism SDK for Web **5-r.4** 的官方示例，和 Framework 一起用 esbuild 打成单文件。
- 许可：[Live2D Open Software License](https://www.live2d.com/eula/live2d-open-software-license-agreement_en.html)，
  另见 SDK 根目录 `LICENSE.md`（年营业额 1000 万日元以上的商业使用者需另行取得 Cubism SDK Release License）。
- 本项目对它的修改（只为适配通话窗）：
  - 画布背景透明；
  - 去掉示例的 UI 精灵、随机表情、背景图；
  - 模型路径改为 `models/<目录名>/`，目录名从 `?model=` 读取；
  - 暴露 `window.__l2d` 供父窗口驱动口型。
- 如果你要发布自己的发行版，建议保留 `app/sample/` 里的原始许可声明，不要移除。

## 3. `ws`

- 许可：MIT，见 <https://github.com/websockets/ws>。
- 用途：WebSocket 服务端（本机插件）与 TTS 的 WebSocket 客户端兜底。

## 4. 模型文件（`models/`，默认不随仓库分发）

模型不在本仓库里。每个 Live2D 模型的许可由作者决定，常见条款包括「禁止二次分发」「禁止商用」。
使用前请阅读模型自带的授权说明；**不要把没有分发许可的模型提交到公开仓库**。

## 5. 图标（`app/app.ico`）

项目图标。如果你从别处拿来，请确认可以随 MIT 一起分发，或替换成自己的。

---

如果你发现这里的许可描述与上游不一致，以上游官方文本为准，并欢迎提 Issue 纠正。
