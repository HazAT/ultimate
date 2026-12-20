import { defineExtension } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import { openaiSecretOrNonOAuthKey } from '../../lib/openai.ts'
import { pcm16Wav } from '../../lib/wav.ts'
import { SpeechApi } from '../speech/api.ts'
import { createRealtimeVoice } from './realtime.ts'

const VOICES = [
  'cedar',
  'marin',
  'alloy',
  'ash',
  'ballad',
  'coral',
  'echo',
  'sage',
  'shimmer',
  'verse',
]
const SPEAK_TIMEOUT_MS = 20_000
const MISSING = 'needs OPENAI_API_KEY in ⌘K → Secrets'

export default function openaiVoice(host: ExtensionHost) {
  const speech = host.need(SpeechApi)
  const key = async (signal: AbortSignal) => {
    const found = await openaiSecretOrNonOAuthKey(host, signal)
    if (!found) throw new Error(`OpenAI voice ${MISSING}`)
    return found
  }
  host.onOpen(async (opened) => {
    const realtime = createRealtimeVoice()
    opened.defer(() => realtime.close())
    opened.defer(
      speech.register({
        id: 'openai',
        label: 'OpenAI',
        voices: VOICES.map((id) => ({ id, label: id })),
        ready: async (signal) => ((await openaiSecretOrNonOAuthKey(host, signal)) ? true : MISSING),
        async synthesize(text, voice, signal) {
          const bounded = AbortSignal.any([signal, AbortSignal.timeout(SPEAK_TIMEOUT_MS)])
          const pcm = await realtime.speak(await key(bounded), text, voice, bounded)
          return { mime: 'audio/wav', data: pcm16Wav(pcm, 24000) }
        },
        warm: async (_voice, signal) => realtime.connect(await key(signal), signal),
      }),
    )
  })
  return defineExtension({ name: 'openai-voice' })
}
