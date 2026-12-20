/** Speech: voice providers register here, and any extension speaks through the one chosen voice, with or without a page. */
import { defineApi } from '../../shared/extension-api.ts'
import type { VoiceRef } from './refs.ts'

/** Playable audio labelled with its MIME type (`audio/wav`, `audio/mpeg`…), in whatever format the provider makes. */
export type SpeechAudio = { mime: string; data: Buffer }

/** What a voice provider extension registers: its voices, readiness and synthesis. Credentials stay inside it. */
export type SpeechProvider = {
  /** Unique id, also the `provider` of each of its `VoiceRef`s. */
  id: string
  /** Name in the voice picker. */
  label: string
  /** Its voices, the first being its default. */
  voices: { id: string; label: string }[]
  /** `true` when it can speak now, else why not, such as the secret it needs. */
  ready(signal: AbortSignal): Promise<true | string>
  /** Speak `text` in voice `voice` (one of `voices`). */
  synthesize(text: string, voice: string, signal: AbortSignal): Promise<SpeechAudio>
  /** Optionally get ready for the next line, such as opening a connection. */
  warm?(voice: string, signal: AbortSignal): Promise<void>
  /** Lines the player may request at once; one after another without it. */
  slots?: number
  /** Text never leaves this machine. */
  local?: boolean
}

/** The speech service. */
export type SpeechService = {
  /** Add a provider; returns its removal. Call it in `onOpen` and `opened.defer` the removal. */
  register(provider: SpeechProvider): () => void
  /** The registered providers, in registration order. */
  providers(): readonly SpeechProvider[]
  /** The voice the user chose, read from durable UI state, so it needs no page. */
  chosen(): Promise<VoiceRef | undefined>
  /**
   * Speak `text` in `voice`, or the chosen voice without one. Throws when that voice cannot speak (System, a missing
   * or unready provider): it never falls back to another provider.
   */
  speak(
    text: string,
    voice?: VoiceRef,
    signal?: AbortSignal,
  ): Promise<SpeechAudio & { voice: VoiceRef }>
}

/** The speech service; providers and consumers `need` it. */
export const SpeechApi = defineApi<SpeechService>()('speech')
