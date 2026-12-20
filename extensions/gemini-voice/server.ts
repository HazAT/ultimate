import { defineExtension } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import { secretsAuthContext } from '../../lib/secrets.ts'
import { pcm16Wav } from '../../lib/wav.ts'
import { SpeechApi } from '../speech/api.ts'
import { geminiSpeech } from './tts.ts'

const VOICES = [
  'Charon',
  'Kore',
  'Sulafat',
  'Achird',
  'Aoede',
  'Iapetus',
  'Puck',
  'Algieba',
  'Despina',
  'Schedar',
]
const SECRET = 'GEMINI_API_KEY'
const MISSING = `needs ${SECRET} in ⌘K → Secrets`
const MS_PER_CHARACTER = 100

export default function geminiVoice(host: ExtensionHost) {
  const speech = host.need(SpeechApi)
  const key = () => secretsAuthContext(host.userHome).env(SECRET)
  host.onOpen(async (opened) => {
    opened.defer(
      speech.register({
        id: 'gemini',
        label: 'Gemini',
        voices: VOICES.map((id) => ({ id, label: id })),
        slots: 3,
        ready: async () => ((await key()) ? true : MISSING),
        async synthesize(text, voice, signal) {
          const found = await key()
          if (!found) throw new Error(`Gemini voice ${MISSING}`)
          const deadline = AbortSignal.timeout(Math.max(20_000, text.length * MS_PER_CHARACTER))
          const pcm = await geminiSpeech(found, text, voice, AbortSignal.any([signal, deadline]))
          return { mime: 'audio/wav', data: pcm16Wav(pcm, 24000) }
        },
      }),
    )
  })
  return defineExtension({ name: 'gemini-voice' })
}
