/**
 * 远程访问：配对 + E2EE + 设备管理（P4）。
 *
 * - 配对码一次有效，5 分钟过期；
 * - 密钥：ECDH(P-256) 协商 → HKDF-SHA256 → AES-256-GCM；
 * - 设备令牌随机 32 字节，可单独吊销；
 * - 传输走 WebSocket 中继（不依赖 TURN/WebRTC 原生模块），内容端到端加密。
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const CODE_TTL_MS = 5 * 60 * 1000
const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'

function b64(buf) {
  return Buffer.from(buf).toString('base64')
}
function unb64(str) {
  return Buffer.from(String(str || ''), 'base64')
}

export class RemoteHub {
  constructor({ stateDir, log = () => {} } = {}) {
    this.stateDir = stateDir
    this.log = log
    this.file = path.join(stateDir, 'remote.json')
    this.codes = new Map()
    this.pending = new Map()
    this.state = this.load()
  }

  load() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'))
      if (raw?.serverPriv && raw?.devices) return raw
    } catch {}
    const ecdh = crypto.createECDH('prime256v1')
    ecdh.generateKeys()
    return {
      version: 1,
      serverPriv: b64(ecdh.getPrivateKey()),
      serverPub: b64(ecdh.getPublicKey()),
      devices: {},
    }
  }

  save() {
    fs.mkdirSync(this.stateDir, { recursive: true })
    fs.writeFileSync(this.file, JSON.stringify(this.state, null, 2))
  }

  serverPub() {
    return this.state.serverPub
  }

  /** 本机生成配对码（需要本机令牌） */
  newPairing({ lan = false, ip = '127.0.0.1', port = 4123 } = {}) {
    const code = Array.from({ length: 6 }, () => CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]).join('')
    const expiresAt = Date.now() + CODE_TTL_MS
    this.codes.set(code, { expiresAt })
    const host = lan ? ip : '127.0.0.1'
    return {
      code,
      expiresAt,
      url: `http://${host}:${port}/remote/`,
      serverPub: this.state.serverPub,
    }
  }

  prune() {
    const now = Date.now()
    for (const [code, info] of this.codes) if (info.expiresAt < now) this.codes.delete(code)
  }

  /** 自动配对（局域网免配对码）：只校验公钥 */
  claimAuto({ pub, name = 'auto' }) {
    return this._issue(pub, name)
  }

  _issue(pub, name) {
    const clientPub = unb64(pub)
    if (clientPub.length !== 65) return { ok: false, code: 'bad_pub', error: '公钥格式不对' }

    const ecdh = crypto.createECDH('prime256v1')
    ecdh.setPrivateKey(unb64(this.state.serverPriv))
    let secret
    try {
      secret = ecdh.computeSecret(clientPub)
    } catch {
      return { ok: false, code: 'bad_pub', error: '公钥无法协商' }
    }

    const deviceId = crypto.randomBytes(8).toString('hex')
    const token = crypto.randomBytes(32).toString('hex')
    const key = deriveKey(secret, deviceId)

    this.state.devices[deviceId] = {
      id: deviceId,
      name: String(name || 'auto').slice(0, 40),
      token,
      clientPub: b64(clientPub),
      keyFingerprint: keyFingerprint(key),
      createdAt: Date.now(),
      lastSeenAt: 0,
      auto: true,
    }
    this.save()
    this.log(`[remote] auto-paired ${deviceId} (${name})`)
    return {
      ok: true,
      deviceId,
      token,
      serverPub: this.state.serverPub,
      fingerprint: this.state.devices[deviceId].keyFingerprint,
    }
  }

  /** 远程设备用配对码换取设备令牌 + 协商密钥 */
  claim({ code, pub, name = 'remote' }) {
    this.prune()
    const upper = String(code || '').trim().toUpperCase()
    const info = this.codes.get(upper)
    if (!info) return { ok: false, code: 'bad_code', error: '配对码无效或已过期' }
    const clientPub = unb64(pub)
    if (clientPub.length !== 65) return { ok: false, code: 'bad_pub', error: '公钥格式不对' }

    const ecdh = crypto.createECDH('prime256v1')
    ecdh.setPrivateKey(unb64(this.state.serverPriv))
    let secret
    try {
      secret = ecdh.computeSecret(clientPub)
    } catch {
      return { ok: false, code: 'bad_pub', error: '公钥无法协商' }
    }

    const deviceId = crypto.randomBytes(8).toString('hex')
    const token = crypto.randomBytes(32).toString('hex')
    const key = deriveKey(secret, deviceId)

    this.state.devices[deviceId] = {
      id: deviceId,
      name: String(name || 'remote').slice(0, 40),
      token,
      clientPub: b64(clientPub),
      keyFingerprint: keyFingerprint(key),
      createdAt: Date.now(),
      lastSeenAt: 0,
    }
    this.codes.delete(upper)
    this.save()
    this.log(`[remote] paired ${deviceId} (${this.state.devices[deviceId].name})`)

    return {
      ok: true,
      deviceId,
      token,
      serverPub: this.state.serverPub,
      fingerprint: this.state.devices[deviceId].keyFingerprint,
    }
  }

  device(deviceId, token) {
    const dev = this.state.devices[deviceId]
    if (!dev || !token) return null
    const a = crypto.createHash('sha256').update(String(token)).digest()
    const b = crypto.createHash('sha256').update(String(dev.token)).digest()
    return crypto.timingSafeEqual(a, b) ? dev : null
  }

  /** 用协商好的密钥解密一帧 */
  open(device, frame) {
    const key = deriveKeyFromDevice(this.state, device)
    const iv = unb64(frame?.iv)
    const ct = unb64(frame?.ct)
    if (iv.length !== 12 || !ct.length) throw new Error('bad frame')
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv)
    const tag = ct.subarray(ct.length - 16)
    decipher.setAuthTag(tag)
    const plain = Buffer.concat([decipher.update(ct.subarray(0, ct.length - 16)), decipher.final()])
    return JSON.parse(plain.toString('utf8'))
  }

  seal(device, obj) {
    const key = deriveKeyFromDevice(this.state, device)
    const iv = crypto.randomBytes(12)
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
    const data = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(obj), 'utf8')), cipher.final()])
    return { iv: b64(iv), ct: b64(Buffer.concat([data, cipher.getAuthTag()])) }
  }

  touch(deviceId) {
    const dev = this.state.devices[deviceId]
    if (!dev) return
    dev.lastSeenAt = Date.now()
    this.save()
  }

  list() {
    return Object.values(this.state.devices).map((d) => ({
      id: d.id,
      name: d.name,
      createdAt: d.createdAt,
      lastSeenAt: d.lastSeenAt,
      fingerprint: d.keyFingerprint,
    }))
  }

  revoke(deviceId) {
    if (!this.state.devices[deviceId]) return false
    delete this.state.devices[deviceId]
    this.save()
    return true
  }
}

function deriveKey(secret, deviceId) {
  return Buffer.from(
    crypto.hkdfSync('sha256', secret, Buffer.from(deviceId), Buffer.from('vc-remote-v1'), 32),
  )
}

function deriveKeyFromDevice(state, device) {
  const ecdh = crypto.createECDH('prime256v1')
  ecdh.setPrivateKey(unb64(state.serverPriv))
  const secret = ecdh.computeSecret(unb64(device.clientPub))
  return deriveKey(secret, device.id)
}

function keyFingerprint(key) {
  const hash = crypto.createHash('sha256').update(key).digest('hex')
  return hash.slice(0, 16).match(/.{4}/g).join('-')
}
