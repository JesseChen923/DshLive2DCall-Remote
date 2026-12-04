# 模型

## 目录约定

```
models/
  <名字>/
    <名字>.model3.json     ← 必须与目录同名（官方示例按目录名拼路径）
    <名字>.moc3
    <名字>.physics3.json   （可选）
    <名字>.cdi3.json       （可选）
    <名字>.2048/
      texture_00.png ...
    Animation/IDLE.motion3.json ...
    Exp3/*.exp3.json ...
```

- 启动时扫描 `models/*/`，取第一个可用项；设置里可以手填 `/models/<dir>/<dir>.model3.json`。
- 没有模型 → 提示层，文字/语音仍可用。
- `models/` 在 `.gitignore` 里：模型许可通常不允许随代码分发。

## 渲染管线（为什么用官方 SDK）

窗口把 Live2D 放在一个 iframe 里跑官方 **Cubism SDK for Web 5-r.4**：

```
app/index.html
  └─ app/live2d.js  → iframe /sample/index.html?model=<dir>
       ├─ live2dcubismcore.min.js   （Core，Proprietary 许可，允许再分发）
       ├─ demo.js                   （Framework + 官方示例，Open Software 许可）
       └─ 通过 postMessage 收：mouth / framing / focus
```

早期方案是 `pixi-live2d-display`（只到 Cubism 4 框架），遇到 moc3 v5 模型会把遮罩画成黑块，
所以换成了官方 5-r.4。`app/vendor/` 里的旧方案没有随开源版附带。

## 取景

`framing` 只改 CSS：`full` = 1.0、`half` = 1.72、`close` = 2.35，`transform-origin` 跟着变。
模型本身不做裁切，所以换模型后如果构图不居中，用「取景」先凑合，长期还是在 Cubism 里调好中心点。

## 口型

- 播放语音时用 `AnalyserNode` 算能量 → 归一化 → `postMessage({type:'mouth', v})`
- 渲染页把它喂给 `window.__l2d.setMouthOpen(v)`（本项目在 demo.js 里暴露的钩子）
- 不播语音时归零；打断时立即归零

## 排错

| 现象 | 原因 / 处理 |
|---|---|
| 提示层说没有模型 | `models/` 是空的，或目录名 ≠ JSON 名 |
| 20 秒超时 | 路径 404 / moc3 版本高于 5-r.4 / 贴图缺失 |
| 白块、黑块、怪嘴 | 模型里被当普通网格画的遮罩层；需要在 Cubism Editor 里按标准遮罩重新导出 |
| 很卡 | 贴图 4096；换 2048，或关掉摄像头预览 |

## 许可

- Core 与 SDK 示例：见 [NOTICE.md](../NOTICE.md)。
- 模型：归模型作者，随包分发前先读它的授权说明。
