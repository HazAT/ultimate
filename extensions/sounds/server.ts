import { defineExtension } from '@earendil-works/pi-durable'
import type { JsonObject } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import { implementAction } from '../../lib/actions.ts'
import { readSettings, userSettingsPath } from '../../lib/settings.ts'
import { SpeechApi } from '../speech/api.ts'
import type { VoiceRef } from '../speech/refs.ts'
import { pcm16Wav } from '../../lib/wav.ts'
import { speakCommand } from './command.ts'
import { SayAction } from './refs.ts'

const TIMEOUT_MS = 20_000

async function settings(host: ExtensionHost) {
  const user = await readSettings(userSettingsPath(host.userHome))
  const project = await host.projectSettings()
  const config: JsonObject = {}
  for (const { sounds } of [user, project])
    if (sounds && typeof sounds === 'object' && !Array.isArray(sounds))
      Object.assign(config, sounds)
  const command = config.command
  return {
    voice: config.voice === 'local' || config.voice === 'off' ? config.voice : 'openai',
    command:
      Array.isArray(command) &&
      command.length > 0 &&
      command.every((arg) => typeof arg === 'string') &&
      command[0].trim()
        ? command
        : undefined,
  }
}

const spokenAudio = new Map<string, { audio: string; mime: string }>()

export default defineExtension({ name: 'sounds' })

export const actions = {
  say: implementAction(SayAction, async (args, { host, signal }) => {
    const { text, voice } = args && typeof args === 'object' && !Array.isArray(args) ? args : {}
    if (typeof text !== 'string' || !text.trim() || text.length > 300)
      throw new Error('Expected { text } of at most 300 characters')
    const config = await settings(host)
    signal.throwIfAborted()
    if (config.voice === 'off') return { audio: null }
    const serverVoice =
      config.voice === 'openai' && voice && typeof voice === 'object' && !Array.isArray(voice)
        ? (voice as VoiceRef)
        : undefined
    const speech = serverVoice ? host.want(SpeechApi) : undefined
    if (config.voice === 'openai' && !speech) return { audio: null }
    const cacheKey = JSON.stringify([config.voice, config.command, serverVoice, text])
    const cached = spokenAudio.get(cacheKey)
    if (cached) return cached
    const speaking = AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)])
    let spoken: { audio: string; mime: string }
    try {
      if (config.voice === 'local') {
        if (!config.command) return { audio: null }
        const pcm = await speakCommand(config.command, text, speaking)
        spoken = { audio: pcm16Wav(pcm, 24000).toString('base64'), mime: 'audio/wav' }
      } else {
        const audio = await speech!.speak(text, serverVoice, speaking)
        spoken = { audio: audio.data.toString('base64'), mime: audio.mime }
      }
    } catch (error) {
      signal.throwIfAborted()
      console.warn('Narrator voice failed', error)
      return { audio: null }
    }
    signal.throwIfAborted()
    spokenAudio.set(cacheKey, spoken)
    if (spokenAudio.size > 50) spokenAudio.delete(spokenAudio.keys().next().value!)
    return spoken
  }),
}
