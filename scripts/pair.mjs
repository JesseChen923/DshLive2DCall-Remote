#!/usr/bin/env node
/**
 * 生成一个远程配对码（不需要打开通话窗口，只要本机插件在跑）。
 *
 *   npm run pair            # 或 node scripts/pair.mjs
 *
 * 配对码 6 位、5 分钟内有效、一次有效；把「远程页地址 + 配对码」发给对方即可。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(HERE, '..')

function readConfig() {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'))
  } catch {
    return {}
  }
}

const config = readConfig()
const port = Number(process.env.LIVE2D_CALL_PORT || config.port || 4123)
const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')

const candidates = [
  process.env.LIVE2D_CALL_STATE,
  path.join(home, 'live2d-call', 'host.json'),
  path.join(ROOT, '.state', 'host.json'),
].filter(Boolean)

let token = ''
let file = ''
for (const candidate of candidates) {
  try {
    const raw = JSON.parse(fs.readFileSync(candidate, 'utf8'))
    if (raw?.token) {
      token = raw.token
      file = candidate
      break
    }
  } catch {}
}

if (!token) {
  console.error('找不到插件令牌（host.json）。先启动插件：npm run host')
  process.exit(1)
}

const res = await fetch(`http://127.0.0.1:${port}/remote/pair`, {
  method: 'POST',
  headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
  body: '{}',
}).catch((error) => {
  console.error(`连不上插件 http://127.0.0.1:${port}：`, error.message)
  process.exit(1)
})

const json = await res.json().catch(() => ({}))
if (!json.code) {
  console.error('生成失败：', json.error || res.status)
  process.exit(1)
}

const minutes = Math.max(1, Math.round((json.expiresAt - Date.now()) / 60000))
console.log('配对码 :', json.code, `（${minutes} 分钟内有效，一次有效）`)
console.log('远程页 :', json.url)
console.log('令牌文件:', file)
console.log('\n提示：远程页只建议在可信局域网使用；跨公网请套 TLS 反代或走 VPN。')
