/* 远程客户端（程序内置，不走浏览器）
   - 配对数据存到程序目录 .state\remote-client.json（由主进程读写）
   - ECDH P-256 → HKDF → AES-256-GCM，与远程版插件同一套协议 */
(function () {
  const enc = new TextEncoder()
  const dec = new TextDecoder()

  const state = {
    base: '',
    key: null,
    creds: null,
    ws: null,
    ready: false,
    closed: false,
    backoff: 1000,
    onReply: null,
    onStatus: null,
    discover: null,
    recoveries: 0,
    pendingAsr: new Map(),
  }

  function toB64(buf) {
    let s = ''
    const b = new Uint8Array(buf)
    for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i])
    return btoa(s)
  }
  function fromB64(str) {
    const bin = atob(str)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
  }

  async function seal(obj) {
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, state.key, enc.encode(JSON.stringify(obj)))
    return { iv: toB64(iv), ct: toB64(ct) }
  }
  async function open(frame) {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(frame.iv) }, state.key, fromB64(frame.ct))
    return JSON.parse(dec.decode(pt))
  }

  async function deriveKey(serverPubB64, privateKey, deviceId) {
    const serverPub = await crypto.subtle.importKey('raw', fromB64(serverPubB64), { name: 'ECDH', namedCurve: 'P-256' }, false, [])
    const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: serverPub }, privateKey, 256)
    const hkdf = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveBits'])
    const raw = await crypto.subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt: enc.encode(deviceId), info: enc.encode('vc-remote-v1') },
      hkdf,
      256,
    )
    return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
  }

  /** 用配对码换取设备凭据，并把凭据存进程序目录 */
  async function pair(base, code) {
    const clean = String(base || '').trim().replace(/\/+$/, '')
    const ecdh = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits', 'deriveKey'])
    const pubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', ecdh.publicKey))
    const res = await fetch(clean + '/remote/claim', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: String(code || '').trim().toUpperCase(), pub: toB64(pubRaw), name: 'desktop-client' }),
    })
    const json = await res.json()
    if (!json.ok) throw new Error(json.error || '配对失败')

    const key = await deriveKey(json.serverPub, ecdh.privateKey, json.deviceId)
    const jwkPriv = await crypto.subtle.exportKey('jwk', ecdh.privateKey)
    const creds = { base: clean, deviceId: json.deviceId, token: json.token, serverPub: json.serverPub, privateKey: jwkPriv, savedAt: Date.now() }
    await window.callHost.remoteSave(creds)
    return creds
  }

  async function start(base, creds) {
    state.base = base
    state.creds = creds
    state.closed = false
    if (!creds?.privateKey) throw new Error('缺少配对信息')
    const privateKey = await crypto.subtle.importKey('jwk', creds.privateKey, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits'])
    if (!creds.serverPub) throw new Error('配对信息缺少 serverPub，请重新配对')
    state.key = await deriveKey(creds.serverPub, privateKey, creds.deviceId)
    connect()
  }

  function connect() {
    if (!state.key) return
    const url = state.base.replace(/^http/, 'ws') + `/remote/ws?device=${encodeURIComponent(state.creds.deviceId)}&token=${encodeURIComponent(state.creds.token)}`
    const ws = new WebSocket(url)
    state.ws = ws
    ws.onopen = async () => {
      state.backoff = 1000
      ws.send(JSON.stringify(await seal({ type: 'hello', protocol: 1 })))
    }
    ws.onmessage = async (ev) => {
      let msg
      try {
        msg = await open(JSON.parse(ev.data))
      } catch {
        return
      }
      if (msg.type === 'ready') {
        state.ready = true
        state.recoveries = 0
        state.onStatus?.('已连接' + (msg.character?.name ? ' · ' + msg.character.name : ''))
        return
      }
      if (msg.type === 'asr') {
        const resolve = state.pendingAsr.get(String(msg.id || ''))
        if (resolve) {
          state.pendingAsr.delete(String(msg.id || ''))
          resolve(msg.text || '')
        }
        return
      }
      if (msg.type === 'reply') {
        state.onReply?.(msg)
        return
      }
      if (msg.type === 'error') {
        const id = String(msg.id || '')
        const reject = state.pendingAsr.get(id)
        if (reject) {
          state.pendingAsr.delete(id)
          reject(new Error(msg.error || msg.code || '识别失败'))
          return
        }
        state.onReply?.({ error: msg.error || msg.code })
      }
    }
    let everReady = false
    ws.onclose = () => {
      const wasReady = state.ready
      state.ready = false
      if (state.closed) return
      if (!wasReady && !everReady) {
        // 换了电脑时旧地址（如 127.0.0.1）连不上：自动重新发现主机，沿用原设备令牌
        if (state.discover && state.recoveries < 2) {
          state.recoveries += 1
          state.onStatus?.('连接失败，正在局域网里重新查找主机…')
          Promise.resolve(state.discover())
            .then((found) => {
              if (found?.base) {
                state.base = found.base
                state.creds.base = found.base
                window.callHost?.remoteSave?.(state.creds)
                connect()
              } else {
                state.onStatus?.('配对信息可能已失效（token 不对）：请在设置里重新生成配对码并重新配对')
              }
            })
            .catch(() => state.onStatus?.('配对信息可能已失效（token 不对）：请重新配对'))
          return
        }
        state.onStatus?.('配对信息可能已失效（token 不对）：请重新生成配对码并重新配对')
        return
      }
      state.onStatus?.(`连接断开，${Math.round(state.backoff / 1000)} 秒后重连…`)
      setTimeout(connect, state.backoff)
      state.backoff = Math.min(state.backoff * 2, 30000)
    }
    ws.onerror = () => {}
  }

  /** 远程识别：把 16k WAV 的 base64 发过去，返回文字 */
  function asr(audioB64, { apiKey = '' } = {}) {
    return new Promise((resolve, reject) => {
      if (!state.ready || !state.ws) return reject(new Error('远程未连接'))
      const id = 'a' + Date.now() + Math.floor(Math.random() * 1000)
      state.pendingAsr.set(id, resolve)
      setTimeout(() => {
        if (state.pendingAsr.has(id)) {
          state.pendingAsr.delete(id)
          reject(new Error('识别超时'))
        }
      }, 30000)
      seal({ type: 'asr', id, audio: audioB64, apiKey })
        .then((frame) => state.ws.send(JSON.stringify(frame)))
        .catch(reject)
    })
  }

  async function send(text, { apiKey = '', tts = true } = {}) {
    if (!state.ready || !state.ws) throw new Error('远程未连接')
    state.ws.send(JSON.stringify(await seal({ type: 'chat', id: 'c' + Date.now(), text, modality: 'text', tts, apiKey })))
  }

  function stop() {
    state.closed = true
    try {
      state.ws?.close()
    } catch {}
  }

  function setDiscover(fn) {
    state.discover = fn
  }

  window.RemoteClient = {
    pair,
    start,
    setDiscover,
    asr,
    send,
    stop,
    set onStatus(fn) {
      state.onStatus = fn
    },
    set onReply(fn) {
      state.onReply = fn
    },
    get ready() {
      return state.ready
    },
  }
})()
