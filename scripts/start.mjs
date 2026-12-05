#!/usr/bin/env node
/**
 * 一键启动：本机插件（4123）+ Electron 窗口。
 *   node scripts/start.mjs [--no-host]
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { findElectron } from '../host/lib/env.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(HERE, '..')


const ELECTRON = findElectron()
let noHost = process.argv.includes('--no-host')
// 远程客户端模式：本机不需要起插件
try {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'))
  if (cfg.mode === 'remote') noHost = true
} catch {}
let hostProc = null

// 本机插件：端口已在监听时它会自己报错退出，不影响窗口
if (!noHost) {
  hostProc = spawn(process.execPath, [path.join(ROOT, 'host', 'standalone.mjs')], {
    cwd: ROOT,
    stdio: 'inherit',
    windowsHide: true,
  })
  hostProc.on('exit', (code) => console.log('[start] host exited', code))
}

const electronEnv = { ...process.env, ELECTRON_DISABLE_SECURITY_WARNINGS: '1' }
delete electronEnv.ELECTRON_RUN_AS_NODE

// 默认走硬件 GPU（强制 SwiftShader 会把 Live2D 压到 ~6fps）。
// VC_SOFT=1 时强制软件渲染，用于远程桌面 / 显卡不可用的情况。
const gpuFlags = process.env.VC_SOFT === '1'
  ? ['--disable-gpu-compositing', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
  : ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader']

const electron = spawn(
  ELECTRON,
  [
    ROOT,
    '--no-sandbox',
    '--disable-gpu-sandbox',
    ...gpuFlags,
    ...process.argv.slice(2).filter((a) => a !== '--no-host'),
  ],
  { cwd: ROOT, stdio: 'inherit', env: electronEnv },
)

electron.on('exit', async (code) => {
  try {
    hostProc?.kill()
  } catch {}
  process.exit(code ?? 0)
})

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    try {
      hostProc?.kill()
      electron.kill()
    } catch {}
    process.exit(0)
  })
}
