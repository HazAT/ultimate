import { createEffect, createRoot, createSignal } from 'solid-js'
import { api, errorMessage, ROOT, useUiState } from '@/sdk/solid'
import { animationFrames } from '../../lib/timers.shared.ts'
import { cell } from '../../lib/cell.web.ts'
import { overshadowed } from '../../lib/errors.shared.ts'
import { SpeakAction } from './refs.ts'
import type { GeminiVoice, OpenAiVoice, ServerVoice } from './refs.ts'
import { createPlayer, fetchedVoice, systemVoice, systemVoices } from './speech.web.ts'
import type { Sentence } from './speech.web.ts'
import { GEMINI_VOICES, VOICES } from './voices.shared.ts'

const GEMINI_REQUESTS = 3

export const BLOCKED = 'Tap ▶ to let this page play sound'

export const speech = createRoot(() => {
  const [voice, setVoice] = useUiState<'system' | 'openai' | 'gemini'>(
    'ext.read-aloud.voice',
    'openai',
  )
  const [storedVoice, setOpenaiVoice] = useUiState('ext.read-aloud.openai-voice', 'cedar')
  const openaiVoice = (): OpenAiVoice => {
    const stored = storedVoice()
    return VOICES.find((known) => known === stored) ?? 'cedar'
  }
  const [storedGemini, setGeminiVoice] = useUiState('ext.read-aloud.gemini-voice', 'Charon')
  const geminiVoice = (): GeminiVoice => {
    const stored = storedGemini()
    return GEMINI_VOICES.find((known) => known === stored) ?? 'Charon'
  }
  const [rate, setRate] = useUiState('ext.read-aloud.rate', 1.1)
  const [keyed, setKeyed] = createSignal<boolean | undefined>()
  const [geminiKeyed, setGeminiKeyed] = createSignal<boolean | undefined>()
  const failure = cell<{ key?: string; message: string } | undefined>(undefined)
  const voices = systemVoices()
  const [voiced, setVoiced] = createSignal(voices.some())
  voices.subscribe(() => setVoiced(voices.some()))
  const provider = (): 'openai' | 'gemini' | undefined => {
    const openaiReady = keyed() === true
    const geminiReady = geminiKeyed() === true
    if (voice() === 'gemini' && geminiReady) return 'gemini'
    if (voice() === 'openai' && openaiReady) return 'openai'
    if (voiced()) return undefined
    if (openaiReady) return 'openai'
    return geminiReady ? 'gemini' : undefined
  }
  const serverVoice = (): ServerVoice | undefined => {
    if (voice() === 'gemini' && geminiKeyed() !== false) return geminiVoice()
    if (voice() === 'openai' && keyed() !== false) return openaiVoice()
    const using = voiced() ? undefined : provider()
    if (using === 'openai') return openaiVoice()
    return using === 'gemini' ? geminiVoice() : undefined
  }
  const fetched = (name: string, slots: number | undefined, voiceNow: () => ServerVoice) =>
    fetchedVoice({
      load: async (text, signal) => {
        const { audio } = await api.action(
          SpeakAction,
          { voice: voiceNow(), text },
          { conversationId: ROOT, signal },
        )
        return `data:audio/wav;base64,${audio}`
      },
      audio: new Audio(),
      slots,
      failed: (error) => {
        failure.set({
          key: player.state.get().key,
          message: `${name} voice: ${errorMessage(error)}`,
        })
        player.stop()
      },
    })
  const openai = fetched('OpenAI', undefined, openaiVoice)
  const gemini = fetched('Gemini', GEMINI_REQUESTS, geminiVoice)
  const system = systemVoice()
  let holding = () => false
  const player = createPlayer({
    rate,
    enabled: () => true,
    listening: () => holding(),
    frame: animationFrames,
    engine: () => {
      const using = provider()
      return using === 'openai' ? openai : using === 'gemini' ? gemini : system
    },
  })
  createEffect(provider, () => player.switched())
  for (const type of ['pointerdown', 'pointerup', 'keydown'] as const)
    addEventListener(
      type,
      () => {
        openai.unlock?.()
        gemini.unlock?.()
        system.unlock?.()
      },
      { capture: true },
    )
  return {
    ...player,
    load(
      key: string,
      sentences: readonly Sentence[],
      streaming: boolean,
      hold: () => boolean = () => false,
    ) {
      failure.set(undefined)
      holding = hold
      player.load(key, sentences, streaming)
    },
    failure,
    voice,
    setVoice,
    openaiVoice,
    setOpenaiVoice,
    geminiVoice,
    setGeminiVoice,
    rate,
    setRate,
    keyed,
    setKeyed,
    geminiKeyed,
    setGeminiKeyed,
    voiced,
    provider,
    serverVoice,
    warm() {
      if (provider() !== 'openai') return
      void api
        .action(SpeakAction, { voice: openaiVoice() }, { conversationId: ROOT })
        .catch(overshadowed)
    },
  }
})

export type Speech = typeof speech
