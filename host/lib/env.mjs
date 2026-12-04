/**
 * 便携版环境发现：DSH 家目录、Node、Electron、API Key。
 * 优先 config.json / 环境变量，其次常见安装位置。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const ROOT = path.resolve(HERE, '..', '..')

let cache = { at: 0, config: null }

export function config() {
  if (cache.config && Date.now() - cache.at < 5000) return cache.config
  try {
    cache.config = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'))
  } catch {
    cache.config = {}
  }
  cache.at = Date.now()
  return cache.config
}

function exists(file) {
  try {
    return fs.existsSync(file)
  } catch {
    return false
  }
}

/** 候选 DSH 家目录（去重） */
export function dshHomes() {
  const c = config()
  const list = [process.env.DSH_HOME, c.dshHome, path.join(os.homedir(), '.dsh')]
  const seen = new Set()
  return list.filter((home) => {
    if (!home) return false
    const key = path.resolve(home).toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** 找到 surfcore 的桌宠令牌文件 */
export function findPetHostFile() {
  const c = config()
  if (c.petHostFile && exists(c.petHostFile)) return c.petHostFile
  for (const home of dshHomes()) {
    const file = path.join(home, 'surfcore', 'pet', 'host.json')
    if (exists(file)) return file
  }
  return path.join(dshHomes()[0] || path.join(os.homedir(), '.dsh'), 'surfcore', 'pet', 'host.json')
}

/** API Key：环境变量 → 各 DSH 家目录的凭据文件（不读 config.json，避免把密钥提交进仓库） */
export function findApiKey() {
  if (process.env.DEEPSEEK_API_KEY) return process.env.DEEPSEEK_API_KEY
  for (const home of dshHomes()) {
    const file = path.join(home, '.credentials.yaml')
    if (!exists(file)) continue
    try {
      const text = fs.readFileSync(file, 'utf8')
      const m = text.match(/^\s*DEEPSEEK_API_KEY:\s*['"]?(sk-[A-Za-z0-9_-]+)/m)
      if (m) return m[1]
    } catch {}
  }
  return ''
}

function listDirs(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => path.join(dir, d.name))
  } catch {
    return []
  }
}

/** Electron：config → VC_ELECTRON → surfcore runtime → dsh-runtimes */
export function findElectron() {
  const c = config()
  const direct = [
    path.join(ROOT, 'runtime', 'electron', 'electron.exe'),
    path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe'),
    c.electronPath,
    process.env.VC_ELECTRON,
  ].filter(Boolean)
  for (const file of direct) if (exists(file)) return file

  for (const home of dshHomes()) {
    for (const dir of listDirs(path.join(home, 'surfcore', 'runtime'))) {
      const file = path.join(dir, 'electron.exe')
      if (exists(file)) return file
    }
    for (const runtime of listDirs(path.join(home, 'dsh-runtimes'))) {
      for (const rel of ['dependencies\\electron\\electron.exe', 'dependencies\\node_modules\\electron\\dist\\electron.exe']) {
        const file = path.join(runtime, rel)
        if (exists(file)) return file
      }
    }
  }
  return 'electron'
}

/** Node：config → NODE_EXE → dsh-runtimes */
export function findNode() {
  const c = config()
  const direct = [path.join(ROOT, 'runtime', 'node', 'node.exe'), c.nodePath, process.env.NODE_EXE].filter(Boolean)
  for (const file of direct) if (exists(file)) return file

  for (const home of dshHomes()) {
    for (const runtime of listDirs(path.join(home, 'dsh-runtimes'))) {
      const file = path.join(runtime, 'dependencies\\node\\bin\\node.exe')
      if (exists(file)) return file
    }
  }
  return process.execPath
}
