/**
 * live2d-call-host：程序 ↔ DSH 之间的本机桥。
 *
 * 职责边界（见 docs/PROTOCOL.md）：
 *  - 鉴权与配对（token 只在自己进程里，桌宠令牌不外泄）
 *  - 把 chat / history / audio 代理给 SurfCore pet-api（人设、记忆、TTS 全在那）
 *  - 本地 ASR（Windows SAPI）与音频代理
 *  - 可选：监听局域网，供另一台设备上的程序连回来
 */
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import dgram from 'node:dgram'
import path from 'node:path'
import crypto from 'node:crypto'
import { pet, discover, PetError } from './pet.mjs'
import { transcribeWav, asrInfo } from './asr.mjs'
import { synthWav, ttsHealth, ttsInfo } from './tts.mjs'
import { RemoteHub } from './remote.mjs'
import { fileURLToPath } from 'node:url'
import { deepseekKey, deepseekAsr } from './deepseek-speech.mjs'

const PROTOCOL = 1
const STATE_HOME = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
const STATE_DIR = path.join(STATE_HOME, 'live2d-call')
/** 首选 ~/.dsh/live2d-call/host.json；沙箱/权限不允许时退回工作区 .state（开发模式）。 */
const LOCAL_STATE = process.env.LIVE2D_CALL_STATE || path.join(process.cwd(), '.state', 'host.json')
const HOST_FILE = path.join(STATE_DIR, 'host.json')
let activeStateFile = null

function candidateFiles() {
  if (activeStateFile) return [activeStateFile] // DSH 插件：固定写到 DSH 家目录
  // 独立运行：先写用户目录，权限不够（只读盘/无家目录）再退回项目 .state/
  return [HOST_FILE, LOCAL_STATE]
}

function writeRecord(rec) {
  let lastError = null
  for (const file of candidateFiles()) {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, JSON.stringify(rec, null, 2))
      return file
    } catch (error) {
      lastError = error
    }
  }
  throw lastError
}

function ensureToken() {
  for (const file of candidateFiles()) {
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (raw?.token && /^[0-9a-f]{64}$/i.test(raw.token)) return { ...raw, version: 1, path: file }
    } catch {}
  }
  const rec = { version: 1, token: crypto.randomBytes(32).toString('hex'), createdAt: Date.now(), lan: false }
  const file = writeRecord(rec)
  return { ...rec, path: file }
}

function json(res, status, body) {
  const data = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'authorization,content-type',
    'access-control-allow-methods': 'GET,POST,OPTIONS',
  })
  res.end(data)
}

function fail(res, status, code, error) {
  json(res, status, { ok: false, code, error })
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (c) => {
      size += c.length
      if (size > limit) {
        reject(Object.assign(new Error('请求体过大'), { code: 'bad_request' }))
        req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

function publicMessage(m) {
  const out = { id: m.id, role: m.role, text: m.text, at: m.at }
  if (m.audio?.key) out.audio = { key: m.audio.key, url: `/api/audio/${m.audio.key}.wav` }
  return out
}

export function createHostServer({ port = 4123, host = '127.0.0.1', lan = false, stateFile = null, autoPair = false } = {}) {
  if (stateFile) activeStateFile = stateFile
  const record = ensureToken()
  const token = record.token
  const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
  const hub = new RemoteHub({ stateDir: path.dirname(record.path || LOCAL_STATE), log: (m) => console.log(m) })
  let remoteWss = null

  const MIME_REMOTE = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
    '.json': 'application/json; charset=utf-8',
  }

  function serveRemoteFile(url, res) {
    const base = path.join(PROJECT_ROOT, 'app', 'remote')
    const rel = decodeURIComponent(url.pathname.replace(/^\/remote\/?/, '')) || 'index.html'
    const file = path.resolve(base, rel)
    if (!file.startsWith(path.resolve(base))) return fail(res, 403, 'bad_request', 'forbidden')
    fs.readFile(file, (error, data) => {
      if (error) return fail(res, 404, 'bad_request', 'not found')
      res.writeHead(200, {
        'content-type': MIME_REMOTE[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'cache-control': 'no-store',
      })
      res.end(data)
    })
  }

  async function handleRemoteWs(req, socket, head, url) {
    const device = hub.device(url.searchParams.get('device') || '', url.searchParams.get('token') || '')
    if (!device) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n')
      socket.destroy()
      return
    }
    const { WebSocketServer } = await import('ws')
    if (!remoteWss) remoteWss = new WebSocketServer({ noServer: true })
    remoteWss.handleUpgrade(req, socket, head, (ws) => onRemoteConnection(ws, device))
  }

  function onRemoteConnection(ws, device) {
    hub.touch(device.id)
    const send = (obj) => {
      try {
        ws.send(JSON.stringify(hub.seal(device, obj)))
      } catch {}
    }
    ws.on('message', async (raw) => {
      let frame = null
      let msg = null
      try {
        frame = JSON.parse(String(raw))
        msg = hub.open(device, frame)
      } catch {
        send({ type: 'error', code: 'crypto', error: '解密失败' })
        return
      }
      hub.touch(device.id)
      if (msg.type === 'hello') {
        let character = null
        try {
          const st = await pet.status()
          character = st?.role ? { name: st.role.name, id: st.role.id } : null
        } catch {}
        send({ type: 'ready', protocol: 1, character, device: { id: device.id, name: device.name } })
        return
      }
      if (msg.type === 'ping') {
        send({ type: 'pong', at: Date.now() })
        return
      }
      if (msg.type === 'asr') {
        const id = String(msg.id || '')
        try {
          const wav = Buffer.from(String(msg.audio || ''), 'base64')
          if (wav.subarray(0, 4).toString('ascii') !== 'RIFF') {
            throw Object.assign(new Error('要 16k/16bit/单声道 WAV'), { code: 'bad_request' })
          }
          let text = ''
          try {
            text = await deepseekAsr(wav, { key: String(msg.apiKey || '') })
          } catch (error) {
            const fallback = await transcribeWav(wav)
            text = fallback.text
          }
          send({ type: 'asr', id, text })
        } catch (error) {
          send({ type: 'error', id, code: error?.code || 'asr_failed', error: error?.message || '识别失败' })
        }
        return
      }
      if (msg.type === 'chat') {
        const id = String(msg.id || '')
        try {
          const text = String(msg.text || '').trim()
          if (!text) throw Object.assign(new Error('text 不能为空'), { code: 'bad_request' })
          const modality = msg.modality === 'voice' ? 'voice' : 'text'
          const result = await pet.chat(text, modality)
          if (!result?.ok) throw Object.assign(new Error(result?.error || 'SurfCore 没有回复'), { code: 'pet_error' })
          const reply = publicMessage(result.reply)
          let audio = null
          if (msg.tts !== false) {
            try {
              const wav = await synthWav(reply.text, { apiKey: String(msg.apiKey || '') })
              audio = { mime: 'audio/wav', data: wav.toString('base64') }
            } catch (error) {
              console.warn('[remote] tts failed:', error?.message || error)
            }
          }
          send({ type: 'reply', id, text: reply.text, at: reply.at, audio, latencyMs: result.latencyMs })
        } catch (error) {
          send({ type: 'error', id, code: error?.code || 'internal', error: error?.message || String(error) })
        }
      }
    })
  }

  const AUDIO_DIR = path.join(path.dirname(record.path || LOCAL_STATE), 'audio')

  /** 用本机 voxd 合成语音；失败就退回 SurfCore 的 TTS（如果它开着）。 */
  async function withLocalAudio(message, apiKey = '') {
    if (!message?.text) return message
    try {
      const wav = await synthWav(message.text, { apiKey })
      const key = 'local-' + crypto.randomBytes(6).toString('hex')
      fs.mkdirSync(AUDIO_DIR, { recursive: true })
      fs.writeFileSync(path.join(AUDIO_DIR, `${key}.wav`), wav)
      return { ...message, audio: { key, url: `/api/audio/${key}.wav` }, voice: ttsInfo.engine }
    } catch {
      return message
    }
  }
  const clients = new Set()
  const lastChatAt = new Map()
  let asrBusy = false
  let wss = null

  const listenHost = lan ? '0.0.0.0' : host

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`)

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'access-control-allow-origin': '*',
        'access-control-allow-headers': 'authorization,content-type',
        'access-control-allow-methods': 'GET,POST,OPTIONS',
        'access-control-max-age': '600',
      })
      res.end()
      return
    }

    // 配对页：不鉴权，只显示连接信息（不含任何密钥以外的东西）
    if (url.pathname === '/' || url.pathname === '/pair') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      res.end(pairPage(lan ? `http://${localIp()}:${port}` : `http://127.0.0.1:${port}`))
      return
    }

    const authed =
      req.headers.authorization === `Bearer ${token}` ||
      (url.searchParams.get('token') || '') === token
    // 远程配对/远程页面是公开入口：配对码本身就是一次性的凭据
    const remotePublic =
      (req.method === 'POST' && url.pathname === '/remote/claim') ||
      (req.method === 'GET' && (url.pathname === '/remote' || url.pathname.startsWith('/remote/')))
    if (!authed && !remotePublic) return fail(res, 401, 'unauthorized', 'token 不对；看 .state/host.json')

    try {
      if (req.method === 'GET' && url.pathname === '/api/hello') {
        let character = null
        let voice = null
        try {
          const st = await pet.status()
          character = st?.role ? { name: st.role.name, id: st.role.id } : (st?.character ?? null)
          voice = st?.voice ?? null
        } catch (e) {
          character = null
        }
        return json(res, 200, {
          ok: true,
          app: 'live2d-call',
          protocol: PROTOCOL,
          version: '0.1.0',
          character,
          voice,
          tts: { engine: ttsInfo.engine, base: ttsInfo.base, online: await ttsHealth() },
          capabilities: { asr: asrInfo.available, tts: (await ttsHealth()) || Boolean(voice), vision: false, lan },
        })
      }

      if (req.method === 'GET' && url.pathname === '/api/status') {
        try {
          const st = await pet.status()
          return json(res, 200, { ok: true, online: true, ...st })
        } catch (e) {
          return json(res, 200, { ok: true, online: false, lastError: e.message })
        }
      }

      if (req.method === 'GET' && url.pathname === '/api/history') {
        const limit = Number(url.searchParams.get('limit')) || 60
        const h = await pet.history(limit)
        const list = Array.isArray(h?.messages) ? h.messages : []
        return json(res, 200, { ok: true, messages: list.map(publicMessage) })
      }

      if (req.method === 'POST' && url.pathname === '/api/chat') {
        const now = Date.now()
        const prev = lastChatAt.get('last') || 0
        if (now - prev < 1500) return fail(res, 429, 'rate_limited', '说太快了，缓一下')
        lastChatAt.set('last', now)
        const body = JSON.parse((await readBody(req, 64 * 1024)).toString('utf8') || '{}')
        const text = String(body.text || '').trim()
        if (!text) return fail(res, 400, 'bad_request', 'text 不能为空')
        if (text.length > 2000) return fail(res, 400, 'bad_request', '单句最多 2000 字')
        const modality = body.modality === 'voice' ? 'voice' : 'text'
        const started = Date.now()
        const result = await pet.chat(text, modality)
        if (!result?.ok || !result.reply) return fail(res, 502, 'pet_error', result?.error || 'SurfCore 没有给出回复')
        const reply = body.tts === false ? publicMessage(result.reply) : await withLocalAudio(publicMessage(result.reply), String(body.apiKey || ''))
        return json(res, 200, {
          ok: true,
          reply,
          voice: result.voice ?? null,
          latencyMs: Date.now() - started,
        })
      }

      if (req.method === 'POST' && url.pathname === '/api/asr') {
        if (asrBusy) return fail(res, 429, 'rate_limited', '上一段还在识别')
        asrBusy = true
        try {
          const wav = await readBody(req, 8 * 1024 * 1024)
          if (wav.subarray(0, 4).toString('ascii') !== 'RIFF') return fail(res, 400, 'bad_request', '要 16k/16bit/单声道 WAV')
          // 优先用 voice-call 插件同源的 DeepSeek 识别；失败再退回 Windows 离线识别
          const reqKey = String(req.headers['x-deepseek-key'] || '')
          if (reqKey || deepseekKey()) {
            try {
              const started = Date.now()
              const text = await deepseekAsr(wav, { key: reqKey })
              return json(res, 200, { ok: true, text, engine: 'deepseek-voice-call', ms: Date.now() - started })
            } catch (error) {
              console.warn('[asr] deepseek 失败，退回本地识别：', error?.message || error)
            }
          }
          const r = await transcribeWav(wav)
          return json(res, 200, { ok: true, text: r.text, engine: asrInfo.engine, confidence: r.confidence, ms: r.ms })
        } finally {
          asrBusy = false
        }
      }

      if (req.method === 'GET' && url.pathname.startsWith('/api/audio/')) {
        const key = decodeURIComponent(url.pathname.slice('/api/audio/'.length)).replace(/\.wav$/i, '')
        if (!/^[a-z0-9_-]{1,80}$/i.test(key)) return fail(res, 400, 'bad_request', 'key 不合法')
        if (key.startsWith('local-')) {
          const file = path.join(AUDIO_DIR, `${key}.wav`)
          if (!fs.existsSync(file)) return fail(res, 404, 'bad_request', '语音已过期')
          const wav = fs.readFileSync(file)
          res.writeHead(200, {
            'content-type': 'audio/wav',
            'content-length': wav.length,
            'cache-control': 'no-store',
            'access-control-allow-origin': '*',
          })
          res.end(wav)
          return
        }
        const buf = await pet.audio(key)
        res.writeHead(200, {
          'content-type': 'audio/wav',
          'content-length': buf.length,
          'cache-control': 'no-store',
          'access-control-allow-origin': '*',
        })
        res.end(buf)
        return
      }

      if (req.method === 'GET' && url.pathname === '/api/events') {
        const since = Number(url.searchParams.get('since')) || 0
        const ev = await pet.events(since)
        return json(res, 200, ev)
      }

      // ---- 远程：配对 / 设备管理 / 静态页 ----
      if (req.method === 'POST' && url.pathname === '/remote/pair') {
        return json(res, 200, { ok: true, ...hub.newPairing({ lan, ip: localIp(), port }) })
      }
      if (req.method === 'GET' && url.pathname === '/remote/info') {
        return json(res, 200, { ok: true, app: 'live2d-call', autoPair, url: `http://${lan ? localIp() : '127.0.0.1'}:${port}/remote/` })
      }
      if (req.method === 'POST' && url.pathname === '/remote/claim') {
        const body = JSON.parse((await readBody(req, 16 * 1024)).toString('utf8') || '{}')
        const code = String(body.code || '').trim()
        const remote = String(req.socket.remoteAddress || '')
        const priv = /^(::ffff:)?(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.|::1$)/.test(remote)
        if (!code && autoPair && priv) {
          const result = hub.claimAuto({ pub: body.pub, name: body.name })
          return json(res, result.ok ? 200 : 400, result)
        }
        const result = hub.claim({ code, pub: body.pub, name: body.name })
        return json(res, result.ok ? 200 : 400, result)
      }
      if (req.method === 'GET' && url.pathname === '/remote/devices') {
        return json(res, 200, { ok: true, devices: hub.list(), serverPub: hub.serverPub() })
      }
      if (req.method === 'POST' && url.pathname === '/remote/revoke') {
        const body = JSON.parse((await readBody(req, 16 * 1024)).toString('utf8') || '{}')
        const ok = hub.revoke(String(body.deviceId || ''))
        return json(res, ok ? 200 : 404, { ok, error: ok ? undefined : '设备不存在' })
      }
      if (req.method === 'GET' && (url.pathname === '/remote' || url.pathname.startsWith('/remote/'))) {
        return serveRemoteFile(url, res)
      }

      return fail(res, 404, 'bad_request', '没有这个接口')
    } catch (error) {
      const code = error?.code || 'internal'
      const status = code === 'bad_request' ? 400 : code === 'pet_offline' ? 503 : 500
      if (!(error instanceof PetError)) console.error('[host]', error)
      return fail(res, status, code, error?.message || String(error))
    }
  })

  // WebSocket：有 ws 就用，没有就退化成纯 HTTP（程序端会自动降级）
  server.on('upgrade', async (req, socket, head) => {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      if (url.pathname === '/remote/ws') {
        await handleRemoteWs(req, socket, head, url)
        return
      }
      if (url.pathname !== '/ws' || (url.searchParams.get('token') || '') !== token) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n')
        socket.destroy()
        return
      }
      const { WebSocketServer } = await import('ws')
      if (!wss) {
        wss = new WebSocketServer({ noServer: true })
        wss.on('connection', (ws) => {
          clients.add(ws)
          ws.on('close', () => clients.delete(ws))
          ws.on('message', async (raw) => {
            let msg = null
            try {
              msg = JSON.parse(String(raw))
            } catch {}
            if (!msg || typeof msg !== 'object') return
            if (msg.type === 'hello') {
              ws.send(JSON.stringify({ type: 'ready', protocol: PROTOCOL }))
              return
            }
            if (msg.type === 'ping') {
              ws.send(JSON.stringify({ type: 'pong', at: msg.at || Date.now() }))
              return
            }
            if (msg.type === 'chat') {
              const id = String(msg.id || '')
              try {
                const body = { text: String(msg.text || '').trim(), modality: msg.modality === 'voice' ? 'voice' : 'text' }
                if (!body.text) throw Object.assign(new Error('text 不能为空'), { code: 'bad_request' })
                const result = await pet.chat(body.text, body.modality)
                if (!result?.ok) throw Object.assign(new Error(result?.error || 'SurfCore 没有回复'), { code: 'pet_error' })
                const reply = msg.tts === false ? publicMessage(result.reply) : await withLocalAudio(publicMessage(result.reply), String(msg.apiKey || ''))
                ws.send(JSON.stringify({ type: 'reply', id, ...reply, latencyMs: result.latencyMs }))
              } catch (error) {
                ws.send(JSON.stringify({ type: 'error', id, code: error?.code || 'internal', error: error?.message || String(error) }))
              }
            }
          })
        })
      }
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req))
    } catch (error) {
      console.error('[host] upgrade failed', error)
      socket.destroy()
    }
  })

  let discovery = null
  function startDiscovery() {
    try {
      discovery = dgram.createSocket('udp4')
      discovery.on('message', (msg, rinfo) => {
        if (String(msg).trim() !== 'DSH_VC_DISCOVER') return
        const reply = JSON.stringify({ app: 'live2d-call', base: `http://${lan ? localIp() : '127.0.0.1'}:${port}`, autoPair })
        try {
          discovery.send(reply, rinfo.port, rinfo.address)
        } catch {}
      })
      discovery.on('error', () => {})
      discovery.bind(4125, '0.0.0.0')
    } catch {}
  }

  function localIp() {
    for (const list of Object.values(os.networkInterfaces())) {
      for (const ni of list || []) {
        if (ni.family === 'IPv4' && !ni.internal) return ni.address
      }
    }
    return '127.0.0.1'
  }

  function pairPage(base) {
    return `<!doctype html><meta charset="utf-8"><title>live2d-call 配对</title>
<style>body{font:14px/1.7 system-ui;background:#0f1115;color:#e6e8ee;padding:32px;max-width:720px;margin:auto}
code{background:#1b1f27;padding:2px 6px;border-radius:6px;word-break:break-all}textarea{width:100%;height:120px;background:#1b1f27;color:#e6e8ee;border:1px solid #2a3040;border-radius:8px}</style>
<h2>Live2D 视频通话 · 本机插件</h2>
<p>把下面这段填进程序的「连接设置」，或在启动时作为环境变量。</p>
<textarea readonly>${base}
${token}</textarea>
<p>基础地址：<code>${base}</code><br>令牌：<code>${token}</code></p>
<p>令牌文件：<code>${HOST_FILE}</code>。不要把它发给别人；换令牌＝删掉该文件后重启插件。</p>`
  }

  return {
    server,
    token,
    record,
    listen: () =>
      new Promise((resolve, reject) => {
        server.once('error', reject)
        server.listen(port, listenHost, () => {
          startDiscovery()
          resolve({ port, host: listenHost, lan })
        })
      }),
    close: () =>
      new Promise((resolve) => {
        try {
          discovery?.close()
          discovery = null
        } catch {}
        for (const ws of clients) {
          try {
            ws.close()
          } catch {}
        }
        try {
          wss?.close()
        } catch {}
        server.close(() => resolve())
      }),
  }
}

export { PROTOCOL, HOST_FILE }
