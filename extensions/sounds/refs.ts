/** Sounds' narrator in the browser: the action that speaks a line. Browser-safe. */
import { actionRef } from '../../shared/extension-api.ts'
import type { VoiceRef } from '../speech/refs.ts'

/**
 * `{ text, voice? }` → `{ audio, mime }`, base64 audio from the local command or speech's provider `voice`. Pass `voice`
 * only when the Speech setting uses a provider voice. `{ audio: null }` leaves the line to the browser.
 */
export const SayAction = actionRef<
  { text: string; voice?: VoiceRef },
  { audio: string | null; mime?: string }
>('sounds', 'say')
