/* 远程客户端：配对 → ECDH/P-256 → HKDF → AES-GCM → WebSocket 中继 */
(() => {
  const $ = (id) => document.getElementById(id)
  const enc = new TextEncoder()
  const dec = new TextDecoder()

  const state = {
    base: location.origin.startsWith('http') ? location.origin : 'http://127.0.0.1:4123',
    key: null,
    deviceId: '',
    token: '',
    ws: null,
    ready: false,
    closedByUser: false,
    backoff: 1000,
    audio: null,
  }

  /* ---------- base64 ---------- */
  function toB64(buf) {
    let s = ''
    const bytes = new Uint8Array(buf)
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i])
    return btoa(s)
  }
  function fromB64(str) {
    const bin = atob(str)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
  }

  /* ---------- 加密 ---------- */
  async function seal(obj) {
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const data = enc.encode(JSON.stringify(obj))
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, state.key, data)
    return { iv: toB64(iv), ct: toB64(ct) }
  }
  async function open(frame) {
    const iv = fromB64(frame.iv)
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, state.key, fromB64(frame.ct))
    return JSON.parse(dec.decode(pt))
  }

  /* ---------- 配对 ---------- */
  async function pair() {
    state.base = $('base').value.trim().replace(/\/+$/, '') || state.base
    const code = $('code').value.trim().toUpperCase()
    if (code.length !== 6) return setStatus('配对码是 6 位', true)

    setStatus('正在配对…')
    try {
      const ecdh = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits'])
      const pubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', ecdh.publicKey))

      const res = await fetch(state.base + '/remote/claim', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code, pub: toB64(pubRaw), name: navigator.platform || 'remote' }),
      })
      const json = await res.json()
      if (!json.ok) throw new Error(json.error || '配对失败')

      const serverPub = await crypto.subtle.importKey(
        'raw',
        fromB64(json.serverPub),
        { name: 'ECDH', namedCurve: 'P-256' },
        false,
        [],
      )
      const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: serverPub }, ecdh.privateKey, 256)
      const hkdfKey = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveBits'])
      const aesRaw = await crypto.subtle.deriveBits(
        { name: 'HKDF', hash: 'SHA-256', salt: enc.encode(json.deviceId), info: enc.encode('vc-remote-v1') },
        hkdfKey,
        256,
      )
      state.key = await crypto.subtle.importKey('raw', aesRaw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
      state.deviceId = json.deviceId
      state.token = json.token
      localStorage.setItem('vc-remote:' + state.base, JSON.stringify({ deviceId: state.deviceId, token: state.token }))
      setStatus('已配对，正在连接…')
      connect()
    } catch (error) {
      setStatus('配对失败：' + error.message, true)
    }
  }

  /* ---------- 连接 ---------- */
  function connect() {
    if (!state.key || !state.deviceId) return
    const wsUrl = state.base.replace(/^http/, 'ws') + `/remote/ws?device=${encodeURIComponent(state.deviceId)}&token=${encodeURIComponent(state.token)}`
    const ws = new WebSocket(wsUrl)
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
        setStatus('已连接' + (msg.character?.name ? ' · ' + msg.character.name : ''))
        $('text').disabled = false
        $('btnSend').disabled = false
        $('btnDrop').disabled = false
        return
      }
      if (msg.type === 'reply') {
        addMsg('her', msg.text)
        if (msg.audio?.data) playAudio(msg.audio.data)
        return
      }
      if (msg.type === 'error') {
        addMsg('her', '⚠️ ' + (msg.error || msg.code))
      }
    }
    ws.onclose = () => {
      state.ready = false
      $('text').disabled = true
      $('btnSend').disabled = true
      if (state.closedByUser) return
      setStatus('连接断开，' + Math.round(state.backoff / 1000) + ' 秒后重连…', true)
      setTimeout(connect, state.backoff)
      state.backoff = Math.min(state.backoff * 2, 30000)
    }
    ws.onerror = () => {}
  }

  /* ---------- UI ---------- */
  function setStatus(text, bad = false) {
    const el = $('status')
    el.textContent = text
    el.className = 'status ' + (bad ? 'bad' : state.ready ? 'ok' : '')
  }
  function addMsg(who, text) {
    const div = document.createElement('div')
    div.className = 'msg ' + (who === 'me' ? 'me' : 'her')
    div.textContent = text
    const meta = document.createElement('div')
    meta.className = 'meta'
    meta.textContent = new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
    div.appendChild(meta)
    $('log').appendChild(div)
    $('log').scrollTop = $('log').scrollHeight
  }
  async function send() {
    const text = $('text').value.trim()
    if (!text || !state.ws || !state.ready) return
    $('text').value = ''
    addMsg('me', text)
    state.ws.send(JSON.stringify(await seal({ type: 'chat', id: 'c' + Date.now(), text, modality: 'text', tts: true })))
  }
  function playAudio(b64) {
    try {
      const blob = new Blob([fromB64(b64)], { type: 'audio/wav' })
      const url = URL.createObjectURL(blob)
      if (state.audio) {
        state.audio.pause()
        URL.revokeObjectURL(state.audio.src)
      }
      const audio = new Audio(url)
      state.audio = audio
      audio.play().catch(() => {})
    } catch {}
  }

  $('btnPair').onclick = pair
  $('btnSend').onclick = send
  $('text').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') send()
  })
  $('btnDrop').onclick = () => {
    state.closedByUser = true
    try {
      state.ws?.close()
    } catch {}
    setStatus('已断开')
    $('btnDrop').disabled = true
  }

  // 预填地址与上次配对信息
  $('base').value = state.base
  const saved = localStorage.getItem('vc-remote:' + state.base)
  if (saved) setStatus('这台设备配对过，输入新的配对码或刷新桌面端配对')
})()
