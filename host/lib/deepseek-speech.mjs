/**
 * 复用「语音通话」插件（voice-call）那套 DeepSeek 语音：
 *   ASR: POST https://api.deepseek.com/v1/tools/asr   (multipart wav) → { text }
 *   TTS: wss  wss://api.deepseek.com/v1/tools/tts?voice_id=stella|tide&format=pcm
 * 鉴权与插件一致：Authorization: Bearer <DEEPSEEK_API_KEY>
 *
 * 密钥来源优先级：环境变量 → DSH 凭据库（.credentials.yaml 的 refs 段）。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { findApiKey } from './env.mjs'

// ws 只在 TTS 里要用（需要自定义 Authorization 头）；没装就给一句人话，不要静默失败。
let WebSocketImpl = null
try {
  WebSocketImpl = (await import('ws')).default
} catch {}

const ASR_URL = process.env.DEEPSEEK_ASR_URL || 'https://api.deepseek.com/v1/tools/asr'
const TTS_URL = process.env.DEEPSEEK_TTS_URL || 'wss://api.deepseek.com/v1/tools/tts'

let cachedKey = { at: 0, value: '' }

/** 读取 DeepSeek API Key：环境变量 → config.json → 各 DSH 家目录凭据 */
export function deepseekKey() {
  if (cachedKey.value && Date.now() - cachedKey.at < 30_000) return cachedKey.value
  cachedKey = { at: Date.now(), value: findApiKey() }
  return cachedKey.value
}

export function pcmToWav(pcm, sampleRate = 24000) {
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + pcm.length, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([header, pcm])
}

/** 合成：返回 24k/16bit/单声道 WAV */
export function deepseekTts(text, { speaker = 'stella', timeoutMs = 60000, key: keyOverride = '' } = {}) {
  const key = keyOverride || deepseekKey()
  if (!key) return Promise.reject(new Error('没有 DeepSeek API Key'))
  if (!WebSocketImpl) return Promise.reject(new Error('缺少 ws 依赖：先 npm install'))
  const url = new URL(TTS_URL)
  url.searchParams.set('voice_id', speaker)
  url.searchParams.set('format', 'pcm')

  return new Promise((resolve, reject) => {
    const socket = new WebSocketImpl(url, { headers: { Authorization: `Bearer ${key}` }, maxPayload: 32 * 1024 * 1024 })
    const chunks = []
    let pending = Buffer.alloc(0)
    let total = 0
    let finished = false
    let settled = false
    const done = (error, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        socket.terminate()
      } catch {}
      error ? reject(error) : resolve(value)
    }
    const timer = setTimeout(() => done(new Error('DeepSeek TTS 超时')), timeoutMs)

    socket.on('open', () => {
      socket.send(JSON.stringify({ event: 'text', text: String(text).slice(0, 2000) }))
      socket.send(JSON.stringify({ event: 'finish_text' }))
    })
    socket.on('message', (data, binary) => {
      const buf = Buffer.isBuffer(data) ? data : Buffer.from(data)
      if (binary) {
        const merged = Buffer.concat([pending, buf])
        const even = merged.length - (merged.length % 2)
        if (even) chunks.push(merged.subarray(0, even))
        pending = merged.subarray(even)
        total += buf.length
        if (total > 32 * 1024 * 1024) done(new Error('TTS 音频过大'))
        return
      }
      let msg = null
      try {
        msg = JSON.parse(buf.toString('utf8'))
      } catch {}
      if (msg?.event === 'finish') {
        finished = true
        if (msg.code !== 'success') return done(new Error(`TTS 失败：${msg.code || 'unknown'}`))
        if (pending.length || !chunks.length) return done(new Error('TTS 返回空音频'))
        done(null, pcmToWav(Buffer.concat(chunks), 24000))
      }
    })
    socket.on('error', (e) => done(new Error(`TTS 连接失败：${e.message}`)))
    socket.on('close', () => {
      if (!finished && !settled) done(new Error('TTS 连接提前关闭'))
    })
  })
}

/** 识别：wav 必须是 16k/16bit/单声道（我们录音就是） */
export async function deepseekAsr(wav, { timeoutMs = 60000, key: keyOverride = '' } = {}) {
  const key = keyOverride || deepseekKey()
  if (!key) throw new Error('没有 DeepSeek API Key')
  const form = new FormData()
  form.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'speech.wav')
  const res = await fetch(ASR_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}` },
    body: form,
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!res.ok) throw new Error(`ASR HTTP ${res.status}`)
  const json = await res.json()
  if (typeof json?.text !== 'string') throw new Error('ASR 返回格式不对')
  return json.text.trim()
}
