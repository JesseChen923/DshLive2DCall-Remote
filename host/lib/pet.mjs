/**
 * SurfCore pet-api 客户端（只在本机插件内使用）。
 *
 * 令牌只存在于插件进程：程序端永远拿不到桌宠令牌。
 * 端口会随 DSH 重启漂移，所以每次调用前按 mtime 重读 host.json。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { findPetHostFile } from './env.mjs'

const STATE_HOME = process.env.DSH_HOME || ''

function hostFile() {
  return findPetHostFile()
}

let cached = { at: 0, mtime: 0, info: null }

/** 读取桌宠发现文件；读不到就退回本地默认端口。 */
export function discover({ force = false } = {}) {
  const file = hostFile()
  let stat = null
  try {
    stat = fs.statSync(file)
  } catch {
    return { baseUrl: 'http://127.0.0.1:50378', token: '', api: '/dsh-surfcore/pet-api', stale: true }
  }
  const mtime = stat.mtimeMs
  if (!force && cached.info && cached.mtime === mtime && Date.now() - cached.at < 5000) return cached.info
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
    const baseUrl = String(raw.baseUrl || 'http://127.0.0.1:50378').replace(/\/+$/, '')
    const info = {
      baseUrl,
      token: String(raw.token || ''),
      api: String(raw.api || '/dsh-surfcore/pet-api').replace(/\/+$/, ''),
      stale: false,
    }
    cached = { at: Date.now(), mtime, info }
    return info
  } catch {
    return { baseUrl: 'http://127.0.0.1:50378', token: '', api: '/dsh-surfcore/pet-api', stale: true }
  }
}

export class PetError extends Error {
  constructor(code, message, status = 0) {
    super(message)
    this.code = code
    this.status = status
  }
}

async function call(pathname, { method = 'GET', body, timeoutMs = 90000, raw = false } = {}) {
  const info = discover()
  if (!info.token) throw new PetError('pet_offline', '找不到 SurfCore 桌宠令牌（host.json）；DSH 可能没启动', 0)
  const url = `${info.baseUrl}${info.api}${pathname}${pathname.includes('?') ? '&' : '?'}token=${encodeURIComponent(info.token)}`
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      method,
      headers: {
        ...(body && !raw ? { 'content-type': 'application/json' } : {}),
        authorization: `Bearer ${info.token}`,
        origin: info.baseUrl,
      },
      body: body && !raw ? JSON.stringify(body) : body,
      signal: controller.signal,
    })
    if (raw) {
      if (!res.ok) throw new PetError('pet_error', `音频获取失败 HTTP ${res.status}`, res.status)
      return Buffer.from(await res.arrayBuffer())
    }
    const text = await res.text()
    let json = null
    try {
      json = JSON.parse(text)
    } catch {
      throw new PetError('pet_error', `SurfCore 返回了非 JSON（HTTP ${res.status}）`, res.status)
    }
    if (!res.ok) throw new PetError(json?.code || 'pet_error', json?.error || `SurfCore HTTP ${res.status}`, res.status)
    return json
  } catch (error) {
    if (error?.name === 'AbortError') throw new PetError('pet_error', 'SurfCore 超时', 0)
    if (error instanceof PetError) throw error
    throw new PetError('pet_offline', `连不上 SurfCore：${error?.message || error}`, 0)
  } finally {
    clearTimeout(timer)
  }
}

export const pet = {
  status: () => call('/status'),
  config: () => call('/config'),
  history: (limit = 60) => call(`/history?limit=${Number(limit) || 60}`),
  chat: (text, modality = 'text') => call('/chat', { method: 'POST', body: { text, modality }, timeoutMs: 120000 }),
  audio: (key, timeoutMs = 30000) => call(`/audio/${encodeURIComponent(key)}.wav`, { raw: true, timeoutMs }),
  events: (since = 0) => call(`/events?since=${Number(since) || 0}&wait=25000`, { timeoutMs: 30000 }),
}
