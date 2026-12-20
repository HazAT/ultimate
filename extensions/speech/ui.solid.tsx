/**
 * Speech for other extensions' browser code: `voices` holds every provider's voices (`providers()`, refreshed when
 * extensions or secrets change), the chosen voice (`chosen()`, `choose(ref)`, kept in durable UI state so the server
 * reads the same choice with no page open) and `speak(text, voice, signal)`, a data URL of the audio for one line.
 */
import { createRoot } from 'solid-js'
import {
  api,
  errorMessage,
  notify,
  ROOT,
  useAction,
  useEvent,
  useSystem,
  useUiState,
} from '@/sdk/solid'
import { CHOSEN_KEY, chosenIn, SYSTEM } from './choice.shared.ts'
import { SpeakAction, VoicesAction, WarmAction } from './refs.ts'
import type { ProviderInfo, VoiceRef } from './refs.ts'

export const voices = createRoot(() => {
  const system = useSystem()
  const loaded = () =>
    system()?.extensions.map((record) => [record.name, record.enabled, record.server?.loadedAt])
  const on = () =>
    system()?.extensions.some((record) => record.name === 'speech' && record.enabled) !== false
  const list = useAction(VoicesAction, null, {
    conversation: ROOT,
    on: loaded,
    onError: (error) => on() && notify({ level: 'error', message: errorMessage(error) }),
  })
  useEvent('secrets:changed', () => void list.refetch())
  const [stored, store] = useUiState<VoiceRef | null>(CHOSEN_KEY, null)
  const legacy = ['voice', 'openai-voice', 'gemini-voice'].map(
    (key) =>
      [
        `ext.read-aloud.${key}`,
        useUiState<string | null>(`ext.read-aloud.${key}`, null)[0],
      ] as const,
  )
  return {
    providers: (): readonly ProviderInfo[] => (on() && list.data()) || [],
    known: () => !on() || list.data() !== undefined,
    chosen: (): VoiceRef | undefined =>
      stored() ?? chosenIn(Object.fromEntries(legacy.map(([key, value]) => [key, value()]))),
    choose: (voice: VoiceRef) => store(voice),
    async speak(text: string, voice: VoiceRef, signal: AbortSignal) {
      const spoken = await api.action(
        SpeakAction,
        { text, voice },
        { conversationId: ROOT, signal },
      )
      return `data:${spoken.mime};base64,${spoken.audio}`
    },
    warm: (voice: VoiceRef) => api.action(WarmAction, { voice }, { conversationId: ROOT }),
  }
})

/** The browser's system voice: plays in a page, never makes audio bytes, so a server caller cannot use it. */
export { SYSTEM }
/** A provider's voice, and a provider as the picker lists it. */
export type { ProviderInfo, VoiceRef }
