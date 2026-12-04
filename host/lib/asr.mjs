/**
 * 本地 ASR：调用 Windows 自带的 System.Speech（zh-CN 识别器）。
 *
 * 优点：完全离线、零费用、不需要任何密钥。
 * 缺点：SAPI 8.0 的中文听写精度一般，适合短句（≤15 秒）。
 * 之后要换云 ASR 只改这里，不动协议。
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SCRIPT = path.join(HERE, '..', 'asr.ps1')

const PS = process.env.SystemRoot
  ? path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  : 'powershell.exe'

export const asrInfo = {
  available: process.platform === 'win32',
  engine: 'sapi-zh-CN',
  note: process.platform === 'win32' ? 'Windows 离线识别（zh-CN）' : '仅 Windows 支持',
}

/** @param {Buffer} wav 16k/16bit/mono WAV 字节 */
export function transcribeWav(wav, { timeoutMs = 30000 } = {}) {
  if (!asrInfo.available) return Promise.reject(Object.assign(new Error('当前平台没有本地 ASR'), { code: 'asr_unavailable' }))
  if (wav.length < 1000) return Promise.reject(Object.assign(new Error('录音太短'), { code: 'bad_request' }))
  if (wav.length > 8 * 1024 * 1024) return Promise.reject(Object.assign(new Error('录音超过 8MB'), { code: 'bad_request' }))

  const tmp = path.join(os.tmpdir(), `vc-asr-${Date.now()}-${Math.random().toString(16).slice(2)}.wav`)
  fs.writeFileSync(tmp, wav)
  const startedAt = Date.now()

  return new Promise((resolve, reject) => {
    const child = spawn(PS, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, '-Path', tmp, '-Culture', 'zh-CN'], {
      windowsHide: true,
    })
    let out = ''
    let err = ''
    const timer = setTimeout(() => {
      child.kill()
      cleanup()
      reject(Object.assign(new Error('语音识别超时'), { code: 'asr_failed' }))
    }, timeoutMs)
    const cleanup = () => {
      clearTimeout(timer)
      try {
        fs.unlinkSync(tmp)
      } catch {}
    }
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (err += d))
    child.on('error', (e) => {
      cleanup()
      reject(Object.assign(new Error(`启动识别器失败：${e.message}`), { code: 'asr_failed' }))
    })
    child.on('close', () => {
      cleanup()
      const line = out.trim().split(/\r?\n/).filter(Boolean).pop() || ''
      let parsed = null
      try {
        parsed = JSON.parse(line)
      } catch {}
      if (!parsed) {
        reject(Object.assign(new Error(`识别器返回异常：${(err || out).slice(0, 200)}`), { code: 'asr_failed' }))
        return
      }
      if (!parsed.ok) {
        const message = parsed.error === 'no-speech' ? '没听到人声，再说一次？' : `识别失败：${parsed.error}`
        reject(Object.assign(new Error(message), { code: parsed.error === 'no-speech' ? 'asr_failed' : 'asr_failed' }))
        return
      }
      resolve({ text: String(parsed.text || '').trim(), confidence: parsed.confidence ?? null, ms: Date.now() - startedAt })
    })
  })
}
