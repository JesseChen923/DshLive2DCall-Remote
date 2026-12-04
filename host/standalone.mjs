#!/usr/bin/env node
/**
 * 独立运行的本机插件（不装进 DSH 也能用）：
 *   node host/standalone.mjs [--port 4123] [--lan]
 * 装进 DSH 的版本见 host/index.js，两者共用 host-server.mjs。
 */
import { createHostServer } from './lib/host-server.mjs'

const argv = process.argv.slice(2)
const portArg = argv.indexOf('--port')
const port = portArg >= 0 ? Number(argv[portArg + 1]) : Number(process.env.LIVE2D_CALL_PORT || 4123)
let lan = argv.includes('--lan')
if (!lan) {
  try {
    const cfg = JSON.parse((await import('node:fs')).readFileSync(new URL('../config.json', import.meta.url), 'utf8'))
    lan = Boolean(cfg.lan)
  } catch {}
}

const host = createHostServer({ port, lan })

try {
  const info = await host.listen()
  const shown = lan ? '0.0.0.0' : '127.0.0.1'
  console.log(`[live2d-call-host] http://${shown}:${info.port}`)
  console.log(`[live2d-call-host] token: ${host.token}`)
  console.log('[live2d-call-host] 配对页: /pair')
} catch (error) {
  console.error('[live2d-call-host] 启动失败：', error.message)
  process.exit(1)
}

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    await host.close()
    process.exit(0)
  })
}
