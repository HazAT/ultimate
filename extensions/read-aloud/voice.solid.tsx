import { createEffect, createRoot, createSignal } from 'solid-js'
import { errorMessage, useUiState } from '@/sdk/solid'
import { SYSTEM, voices } from '../speech/ui.solid.tsx'
import type { VoiceRef } from '../speech/ui.solid.tsx'
import { animationFrames } from '../../lib/timers.shared.ts'
import { cell } from '../../lib/cell.web.ts'
import { overshadowed } from '../../lib/errors.shared.ts'
import { createPlayer, fetchedVoice, systemVoice, systemVoices } from './speech.web.ts'
import type { Sentence, SpeechEngine } from './speech.web.ts'

export const BLOCKED = 'Tap ▶ to let this page play sound'

export const speech = createRoot(() => {
  const [rate, setRate] = useUiState('ext.read-aloud.rate', 1.1)
  const failure = cell<{ key?: string; message: string } | undefined>(undefined)
  const systemList = systemVoices()
  const [voiced, setVoiced] = createSignal(systemList.some())
  systemList.subscribe(() => setVoiced(systemList.some()))
  const ready = (voice: VoiceRef | undefined) =>
    voice &&
    voices
      .providers()
      .some(
        (provider) =>
          provider.id === voice.provider &&
          provider.ready &&
          provider.voices.some((known) => known.id === voice.id),
      )
  const serverVoice = (): VoiceRef | undefined => {
    const chosen = voices.chosen()
    if (chosen?.provider === SYSTEM) return undefined
    if (chosen && (ready(chosen) || !voices.known())) return chosen
    if (chosen || voiced()) return undefined
    const first = voices.providers().find((provider) => provider.ready)
    return first && { provider: first.id, id: first.voices[0].id }
  }
  const unavailable = () => {
    const chosen = voices.chosen()
    return !serverVoice() && !voiced() && chosen?.provider !== SYSTEM
  }
  const engines = new Map<string, SpeechEngine>()
  const engineFor = (provider: string) => {
    const info = () => voices.providers().find((each) => each.id === provider)
    const slots = info()?.slots
    const key = `${provider} ${slots ?? 1}`
    const known = engines.get(key)
    if (known) return known
    const made = fetchedVoice({
      load: (text, signal) => {
        const voice = serverVoice()
        if (voice?.provider !== provider) throw new Error('The voice changed')
        return voices.speak(text, voice, signal)
      },
      audio: new Audio(),
      slots,
      failed: (error) => {
        failure.set({
          key: player.state.get().key,
          message: `${info()?.label ?? provider} voice: ${errorMessage(error)}`,
        })
        player.stop()
      },
    })
    engines.set(key, made)
    return made
  }
  const system = systemVoice()
  let holding = () => false
  const player = createPlayer({
    rate,
    enabled: () => true,
    listening: () => holding(),
    frame: animationFrames,
    engine: () => {
      const using = serverVoice()?.provider
      return using ? engineFor(using) : system
    },
  })
  createEffect(
    () => {
      const using = serverVoice()?.provider
      return using && `${using} ${voices.providers().find((each) => each.id === using)?.slots ?? 1}`
    },
    () => player.switched(),
  )
  for (const type of ['pointerdown', 'pointerup', 'keydown'] as const)
    addEventListener(
      type,
      () => {
        for (const engine of engines.values()) engine.unlock?.()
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
      if (unavailable())
        failure.set({
          key,
          message: 'No voice can speak: choose one in the speech settings, or add its secret',
        })
      player.load(key, sentences, streaming)
    },
    failure,
    rate,
    setRate,
    voiced,
    serverVoice,
    local: () => {
      const using = serverVoice() ?? voices.chosen()
      if (!using || using.provider === SYSTEM) return false
      const provider = voices.providers().find((each) => each.id === using.provider)
      return !provider || provider.local === true
    },
    warm() {
      const voice = serverVoice()
      if (voice) void voices.warm(voice).catch(overshadowed)
    },
  }
})

export type Speech = typeof speech
