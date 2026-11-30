import type { GeminiVoice, OpenAiVoice } from './refs.ts'

export const VOICES: readonly OpenAiVoice[] = [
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

export const GEMINI_VOICES: readonly GeminiVoice[] = [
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

export const MAX_SPOKEN = 2000
