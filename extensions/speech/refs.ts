/** Speech in the browser: the voices every provider offers, the one chosen voice, and audio for a line. Browser-safe. */
import { actionRef } from '../../shared/extension-api.ts'

/** One voice of one provider, both named explicitly: `{ provider: 'openai', id: 'marin' }`. */
export type VoiceRef = { provider: string; id: string }

/**
 * A provider as the picker shows it: its voices, whether it can speak now (`ready`, else `why` not), how many
 * lines it makes at once (`slots`), and `local` when text never leaves this machine (Read aloud then skips its remote
 * rewrite).
 */
export type ProviderInfo = {
  id: string
  label: string
  voices: { id: string; label: string }[]
  ready: boolean
  why?: string
  slots?: number
  local?: boolean
}

/** `null` → every registered provider, sorted by label so the picker keeps its order across reloads. System is not listed: the browser adds it. */
export const VoicesAction = actionRef<null, ProviderInfo[]>('speech', 'voices')

/**
 * `{ text, voice? }` → `{ mime, audio, voice }`: the text spoken by `voice`, or the chosen voice without one, as base64
 * audio of that MIME type. Fails with the reason when that voice cannot speak; never another provider.
 */
export const SpeakAction = actionRef<
  { text: string; voice?: VoiceRef },
  { mime: string; audio: string; voice: VoiceRef }
>('speech', 'speak')

/** `{ voice }` → `{}`: let the voice's provider get ready for the next line (OpenAI opens its connection). */
export const WarmAction = actionRef<{ voice: VoiceRef }, Record<string, never>>('speech', 'warm')
