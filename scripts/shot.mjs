#!/usr/bin/env node
/** 截图自检：node scripts/shot.mjs [输出 png] —— 需要能拿到 Electron。 */
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { findElectron } from '../host/lib/env.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(HERE, '..')
const ELECTRON = process.env.VC_ELECTRON || findElectron()
const out = process.argv[2] || path.join(ROOT, 'out', 'shot.png')

const env = {
  ...process.env,
  VC_SHOT: out,
  VC_SHOT_DELAY: process.env.VC_SHOT_DELAY || '9000',
  ELECTRON_DISABLE_SECURITY_WARNINGS: '1',
}
delete env.ELECTRON_RUN_AS_NODE

const child = spawn(ELECTRON, [ROOT, '--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'], {
  cwd: ROOT,
  stdio: 'inherit',
  env,
})
child.on('exit', (code) => process.exit(code ?? 0))
