#!/usr/bin/env node
/**
 * 提交前自检（CI 也跑这个）：
 *  1) 所有 JS/ESM 文件过一遍 `node --check`
 *  2) JSON 文件能解析
 *  3) 必需文件在位
 *  4) 源码里没有残留的 API Key / 令牌
 *
 *   node scripts/check.mjs
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(HERE, '..')

const SKIP_DIRS = new Set(['node_modules', '.git', '.state', '.userdata', 'out', 'dist', 'models', 'runtime'])
const JS_EXT = new Set(['.js', '.mjs', '.cjs'])

const files = []
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') && entry.name !== '.github') continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue
      walk(full)
    } else {
      files.push(full)
    }
  }
}
walk(ROOT)

const problems = []
let checkedJs = 0

for (const file of files) {
  const rel = path.relative(ROOT, file)
  const ext = path.extname(file).toLowerCase()

  if (JS_EXT.has(ext)) {
    if (file.includes(`${path.sep}app${path.sep}sample${path.sep}demo.js`)) continue // SDK 构建产物，跳过
    const r = spawnSync(process.execPath, ['--check', file], { stdio: 'ignore' })
    checkedJs++
    if (r.status !== 0) problems.push(`语法错误 ${rel}`)
    continue
  }

  if (ext === '.json') {
    try {
      JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch (error) {
      problems.push(`JSON 解析失败 ${rel}: ${error.message}`)
    }
  }
}

// 必需的骨架文件
for (const need of [
  'package.json',
  'LICENSE',
  'NOTICE.md',
  'README.md',
  'config.example.json',
  'host/standalone.mjs',
  'host/lib/host-server.mjs',
  'app/index.html',
  'app/sample/demo.js',
  'app/sample/live2dcubismcore.min.js',
  'electron/main.cjs',
  'models/README.md',
]) {
  if (!fs.existsSync(path.join(ROOT, need))) problems.push(`缺少文件 ${need}`)
}

// 明显的密钥残留（真实 key 形如 sk-xxxxx，长度 > 20）
const secretRe = /sk-[A-Za-z0-9_-]{24,}/
for (const file of files) {
  const ext = path.extname(file).toLowerCase()
  if (!['.js', '.mjs', '.cjs', '.json', '.md', '.yml', '.yaml', '.html'].includes(ext)) continue
  if (file.includes(`${path.sep}app${path.sep}sample${path.sep}demo.js`)) continue
  const text = fs.readFileSync(file, 'utf8')
  if (secretRe.test(text)) problems.push(`疑似密钥 ${path.relative(ROOT, file)}`)
}

if (problems.length) {
  console.error(`✗ ${problems.length} 个问题：\n`)
  for (const p of problems) console.error(' -', p)
  process.exit(1)
}

console.log(`✓ 检查通过：${checkedJs} 个 JS 文件、${files.length} 个文件`)
