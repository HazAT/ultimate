/** Voice input in the browser: whether a transcriber (a local `dictation.command` or an OpenAI API key) is set up, and the transcription actions. Browser-safe. */
import { actionRef } from '../../shared/extension-api.ts'

/** Whether voice input works: `available` with an OpenAI API key, else `reason` says what to do. */
export type VoiceStatus = { available: true } | { available: false; reason: string }

/**
 * The page-wide dictation settings, kept under `dictation` in the user's settings for every project. `streaming`
 * (experimental, off by default) transcribes each pause while recording; `pauseMs`, set only in the file, is the
 * silence that ends a streamed segment.
 */
export type DictationSettings = {
  talk: 'hold' | 'tap'
  shortcut: string
  cues: boolean
  streaming: boolean
  pauseMs: number
}

/** No arguments → the user's dictation settings, defaults filled in. */
export const SettingsAction = actionRef<null, DictationSettings>('dictation', 'settings')
/** Some of the dictation settings (all but `pauseMs`) → all of them, after writing the given ones to the user's settings. */
export const SetSettingsAction = actionRef<
  Partial<Omit<DictationSettings, 'pauseMs'>>,
  DictationSettings
>('dictation', 'setSettings')

/** No arguments → whether a local command or an OpenAI API key can transcribe. */
export const StatusAction = actionRef<null, VoiceStatus>('dictation', 'status')
/** `{ audio: base64, mimeType }` → the transcribed text. Fails with a message the composer shows as is. */
export const TranscribeAction = actionRef<{ audio: string; mimeType: string }, { text: string }>(
  'dictation',
  'transcribe',
)
/**
 * One streamed segment of a take: `take` (a UUID) and `index` (0, 1, …) key it, `audio` is base64 `audio/wav` → its
 * text, `''` for silence. A durable effect with one committed result per take and index: a repeat (a retry after a
 * reload or a restart) returns the stored text or waits for the running transcription; an interrupted or failed
 * attempt may run again.
 */
export const SegmentAction = actionRef<
  { take: string; index: number; audio: string },
  { text: string }
>('dictation', 'segment')
