# 作为 DSH 插件运行（可选）

`host/` 本身就是独立进程：`npm run host` 就能工作，**不需要**装进 DSH。
把它做成 Cordis 插件只是为了「DSH 启动时顺带把通话插件拉起来」。

## 两种跑法

| 方式 | 命令 | 适合 |
|---|---|---|
| 独立进程 | `npm run host` | 开发、排查、只想用通话功能 |
| DSH 插件 | 见下 | 希望 DSH 一启动就带着它 |

## 插件外壳

`host/index.js` 导出 Cordis 的 `apply(ctx, config)`：

```js
export const name = 'dsh-live2d-call-host'

export function apply(ctx, config = {}) {
  // config: { port=4123, lan=false, autoPair=true, stateFile? }
}
```

`host/cordis.patch.yml` 是给 DSH 的注入片段（默认关掉 `lan` 和 `autoPair`，按需改）：

```yaml
- insert:
    - id: live2d-call-host
      name: dsh-live2d-call-host
      config:
        port: 4123
        lan: false
        autoPair: false
```

装法取决于你的 DSH 版本（插件目录 / bundle patch），本仓库不锁定具体路径；
只要 `host/index.js` 能被解析到、`ws` 能装到旁边即可。

## 和 SurfCore 的关系

- 插件启动时读 `~/.dsh/surfcore/pet/host.json`（`DSH_HOME` → `config.dshHome` → `~/.dsh`）；
- 端口漂移会自动重读，不需要重启插件；
- 找不到令牌时 `/api/chat` 返回 `pet_offline`，窗口会提示「SurfCore 没启动」。

## 状态文件

- DSH 插件模式：固定写 `~/.dsh/live2d-call/host.json`（可用 `config.stateFile` 覆盖）；
- 独立模式：先试用户目录，失败退回项目 `.state/host.json`。
