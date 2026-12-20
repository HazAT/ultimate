import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { defineExtension } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import { implementAction } from '../../lib/actions.ts'
import { SpeechApi } from './api.ts'
import type { SpeechProvider, SpeechService } from './api.ts'
import { chosenIn, MAX_SPOKEN, SYSTEM } from './choice.shared.ts'
import { SpeakAction, VoicesAction, WarmAction } from './refs.ts'
import type { VoiceRef } from './refs.ts'

const registry = (host: Pick<ExtensionHost, 'resource'>) =>
  host.resource('speech.providers', () => new Map<string, SpeechProvider>())

function voiceOf(value: unknown): VoiceRef | undefined {
  if (value === undefined) return undefined
  const { provider, id } = (value ?? {}) as Partial<VoiceRef>
  if (typeof provider !== 'string' || typeof id !== 'string')
    throw new Error('Expected voice as { provider, id }')
  return { provider, id }
}

export function speechService(host: Pick<ExtensionHost, 'resource' | 'uiState'>): SpeechService {
  const providers = registry(host)
  const chosen = async () => chosenIn(await host.uiState(BACKGROUND_CONTEXT))
  return {
    register(provider) {
      if (provider.id === SYSTEM) throw new Error('"system" is the browser voice; pick another id')
      if (providers.has(provider.id))
        throw new Error(
          `Voice provider ${provider.id} is already registered: give it another id, or disable the extension that registered it`,
        )
      providers.set(provider.id, provider)
      return () => {
        if (providers.get(provider.id) === provider) providers.delete(provider.id)
      }
    },
    providers: () => [...providers.values()],
    chosen,
    async speak(text, voice, signal = AbortSignal.timeout(60_000)) {
      const using = voice ?? (await chosen())
      if (!using) throw new Error('No voice chosen: pick one in Read aloud’s speech settings')
      if (using.provider === SYSTEM)
        throw new Error('The system voice plays only in a browser; choose or pass a server voice')
      const provider = providers.get(using.provider)
      if (!provider) throw new Error(`Voice provider ${using.provider} is not installed or is off`)
      if (!provider.voices.some((known) => known.id === using.id))
        throw new Error(`${provider.label} has no voice ${using.id}`)
      const ready = await provider.ready(signal)
      if (ready !== true) throw new Error(`${provider.label} voice: ${ready}`)
      return { ...(await provider.synthesize(text, using.id, signal)), voice: using }
    },
  }
}

export default function speech(host: ExtensionHost) {
  host.implement(SpeechApi, speechService(host))
  return defineExtension({ name: 'speech' })
}

export const actions = {
  voices: implementAction(VoicesAction, async (_args, { host, signal }) =>
    Promise.all(
      [...registry(host).values()]
        .toSorted((a, b) => a.label.localeCompare(b.label))
        .map(async (provider) => {
          const ready = await provider.ready(signal)
          return {
            id: provider.id,
            label: provider.label,
            voices: provider.voices,
            ready: ready === true,
            ...(ready === true ? {} : { why: ready }),
            ...(provider.slots ? { slots: provider.slots } : {}),
            ...(provider.local ? { local: true } : {}),
          }
        }),
    ),
  ),
  speak: implementAction(SpeakAction, async (args, { host, signal }) => {
    const { text, voice } = (
      args && typeof args === 'object' && !Array.isArray(args) ? args : {}
    ) as { text?: unknown; voice?: unknown }
    if (typeof text !== 'string' || !text.trim() || text.length > MAX_SPOKEN)
      throw new Error(`Expected text of at most ${MAX_SPOKEN} characters`)
    const spoken = await speechService(host).speak(text, voiceOf(voice), signal)
    return { mime: spoken.mime, audio: spoken.data.toString('base64'), voice: spoken.voice }
  }),
  warm: implementAction(WarmAction, async (args, { host, signal }) => {
    const voice = voiceOf((args as { voice?: unknown } | null)?.voice)
    const provider = voice && registry(host).get(voice.provider)
    if (voice && provider?.warm && (await provider.ready(signal)) === true)
      await provider.warm(voice.id, signal)
    return {}
  }),
}
