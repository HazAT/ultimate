/** Read aloud: text-to-speech with the same OpenAI or Gemini voices the speech player uses. */
import { defineApi } from '../../shared/extension-api.ts'
import type { ServerVoice } from './refs.ts'

export type ReadAloudService = {
  /**
   * Return signed little-endian PCM16, mono at 24 kHz, in an OpenAI or Gemini voice (the name picks the provider), or
   * undefined when that provider has no key.
   */
  speak(text: string, voice: ServerVoice, signal: AbortSignal): Promise<Buffer | undefined>
}

/** Server speech for other extensions; `want` it, read-aloud is optional. */
export const ReadAloudApi = defineApi<ReadAloudService>()('read-aloud')
