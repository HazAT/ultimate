import type { VoiceRef } from './refs.ts'

export const SYSTEM = 'system'
export const MAX_SPOKEN = 2000
export const CHOSEN_KEY = 'ext.speech.voice'

const isVoice = (value: unknown): value is VoiceRef =>
  !!value &&
  typeof value === 'object' &&
  typeof (value as VoiceRef).provider === 'string' &&
  typeof (value as VoiceRef).id === 'string'

export function chosenIn(ui: Record<string, unknown>): VoiceRef | undefined {
  const stored = ui[CHOSEN_KEY]
  if (isVoice(stored)) return stored
  const before = ui['ext.read-aloud.voice']
  if (before === 'system') return { provider: SYSTEM, id: 'default' }
  if (before === 'gemini') {
    const id = ui['ext.read-aloud.gemini-voice']
    return { provider: 'gemini', id: typeof id === 'string' ? id : 'Charon' }
  }
  const openai = ui['ext.read-aloud.openai-voice']
  if (before === 'openai' || (before == null && typeof openai === 'string'))
    return { provider: 'openai', id: typeof openai === 'string' ? openai : 'cedar' }
  return undefined
}
