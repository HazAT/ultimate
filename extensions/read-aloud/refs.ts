/** Read aloud in the browser: the actions that prepare a message for listening and voice it. Browser-safe. */
import { actionRef } from '../../shared/extension-api.ts'

/** An OpenAI voice of the realtime speech model; cedar and marin sound best. */
export type OpenAiVoice =
  | 'cedar'
  | 'marin'
  | 'alloy'
  | 'ash'
  | 'ballad'
  | 'coral'
  | 'echo'
  | 'sage'
  | 'shimmer'
  | 'verse'

/** A Gemini TTS voice; Charon is the default. */
export type GeminiVoice =
  | 'Charon'
  | 'Kore'
  | 'Sulafat'
  | 'Achird'
  | 'Aoede'
  | 'Iapetus'
  | 'Puck'
  | 'Algieba'
  | 'Despina'
  | 'Schedar'

/** A voice the server speaks with: OpenAI's names are lowercase, Gemini's capitalised, so the name picks the provider. */
export type ServerVoice = OpenAiVoice | GeminiVoice

/** One section of a message, rewritten for listening, with the number of sections the message has. */
export type PreparedSection = { sections: number; spoken: string }

/**
 * `{ text, section }` → section `section` (from 0) of the Markdown `text`, rewritten for listening, with the number of
 * sections the text has. Cached by the section's text.
 */
export const PrepareAction = actionRef<{ text: string; section: number }, PreparedSection>(
  'read-aloud',
  'prepare',
)

/**
 * `{ voice, text }` → `{ audio }`, the text read aloud by that OpenAI or Gemini voice as base64 WAV; aborting the
 * request cancels it. Without text it only opens the OpenAI connection, so the first sentence starts sooner.
 */
export const SpeakAction = actionRef<{ voice: ServerVoice; text?: string }, { audio?: string }>(
  'read-aloud',
  'speak',
)

/** `null` → `{ openai, gemini }`: whether each provider has a key, so its voice can speak. */
export const SpeechStatusAction = actionRef<null, { openai: boolean; gemini: boolean }>(
  'read-aloud',
  'status',
)
