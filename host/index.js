/**
 * DSH（Cordis）插件外壳：和 standalone 共用同一套 server。
 *
 * 不依赖 DSH 的 webServer：程序连的是 127.0.0.1:4123，和 DSH 自己的端口解耦，
 * DSH 升级/换端口都不影响通话。
 */
import path from 'node:path'
import os from 'node:os'
import { createHostServer } from './lib/host-server.mjs'

export const name = 'dsh-live2d-call-host'

export function apply(ctx, config = {}) {
  const port = Number(config.port || 4123)
  const lan = Boolean(config.lan)
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  const stateFile = config.stateFile || path.join(home, 'live2d-call', 'host.json')
  const autoPair = config.autoPair !== false

  let host = null
  let disposed = false

  ctx.effect(() => {
    host = createHostServer({ port, lan, stateFile, autoPair })
    host
      .listen()
      .then(() => {
        ctx.logger?.info?.(`[live2d-call-host] listening on ${lan ? '0.0.0.0' : '127.0.0.1'}:${port}`)
        console.log(`[live2d-call-host] listening on ${lan ? '0.0.0.0' : '127.0.0.1'}:${port}`)
      })
      .catch((error) => {
        console.error('[live2d-call-host] listen failed:', error.message)
      })

    return async () => {
      disposed = true
      try {
        await host?.close()
      } catch {}
    }
  }, 'live2d-call-host: server teardown')

  ctx.on?.('dispose', () => {
    if (disposed) return
    try {
      host?.close()
    } catch {}
  })
}
