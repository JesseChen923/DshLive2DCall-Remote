/**
 * 语音输出：复用「语音通话」插件（voice-call）的 DeepSeek 语音。
 * 离线音色（voxd / piper）已关闭，不再作为兜底。
 *
 *   TTS: wss://api.deepseek.com/v1/tools/tts?voice_id=stella|tide&format=pcm
 *   鉴权: Authorization: Bearer <DEEPSEEK_API_KEY>
 */
import { deepseekKey, deepseekTts } from './deepseek-speech.mjs'

export const ttsInfo = {
  engine: 'deepseek-voice-call',
  base: 'wss://api.deepseek.com/v1/tools/tts',
  get speaker() {
    return process.env.DEEPSEEK_TTS_VOICE || 'stella'
  },
}

export async function ttsHealth() {
  return Boolean(deepseekKey())
}

/** @returns {Promise<Buffer>} 24k/16bit/mono WAV */
export async function synthWav(text, { voice, timeoutMs = 60000, apiKey = '' } = {}) {
  return deepseekTts(String(text || '').slice(0, 2000), {
    speaker: voice || ttsInfo.speaker,
    timeoutMs,
    key: apiKey,
  })
}
