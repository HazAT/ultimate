import type { Dictation } from '@/sdk/solid'
import { retryAfter } from '../../lib/timers.shared.ts'
import type { Samples, Sink, TakeEvent } from './capture.web.ts'
import { createSegmenter, wav } from './segmenter.web.ts'
import { stream, streamed, transcribing } from './stream.web.ts'
import type { StreamEvent, StreamState } from './stream.web.ts'

const SEGMENT_ATTEMPTS = 6
const RETRY_MS = 1500

type Capture = {
  onSamples: (listener: Samples) => () => void
  onTake: (listener: (sink: Sink, event: TakeEvent) => void) => () => void
}

export type Placer = ReturnType<NonNullable<typeof Dictation.input>['place']>

export function createStreaming(
  capture: Capture,
  options: {
    sink: () => Sink
    on: () => boolean
    pauseMs: () => number
    mine: () => boolean
    placer: (edited: () => void) => Placer
    sendsOnStop: () => boolean
    failed: (failure: unknown) => void
    segment: (take: string, index: number, audio: Blob) => Promise<string>
    changed?: () => void
    edited?: () => void
  },
) {
  let state: StreamState = { phase: 'idle' }
  const set = (next: StreamState) => {
    state = next
    options.changed?.()
  }
  let placer: Placer | undefined
  let stopSamples: (() => void) | undefined
  const retries = new Set<() => void>()

  const stopWork = () => {
    stopSamples?.()
    stopSamples = undefined
    for (const cancel of retries) cancel()
    retries.clear()
  }
  const dispatch = (event: StreamEvent) => {
    set(stream(state, event))
    if (placer && !placer.place(streamed(state))) stopWork()
  }
  const live = (take: string) =>
    (state.phase === 'recording' || state.phase === 'finalizing') &&
    state.take === take &&
    !placer?.edited()

  function send(take: string, index: number, audio: Blob, attempt = 1) {
    void options.segment(take, index, audio).then(
      (text) => {
        if (live(take)) dispatch({ type: 'heard', take, index, text })
      },
      (failure: unknown) => {
        if (!live(take)) return
        if (attempt >= SEGMENT_ATTEMPTS) {
          options.failed(failure)
          dispatch({ type: 'heard', take, index, text: '' })
          return
        }
        const cancel = retryAfter(RETRY_MS * attempt, () => {
          retries.delete(cancel)
          if (live(take)) send(take, index, audio, attempt + 1)
        })
        retries.add(cancel)
      },
    )
  }

  function begin() {
    const take = crypto.randomUUID()
    placer = options.placer(() => {
      stopWork()
      options.changed?.()
      options.edited?.()
    })
    set(stream(state, { type: 'start', take }))
    let cut: ReturnType<typeof createSegmenter> | undefined
    stopSamples = capture.onSamples((chunk, sampleRate) => {
      cut ??= createSegmenter(sampleRate, options.pauseMs())
      const segment = cut(chunk)
      if (!segment || state.phase !== 'recording' || !live(take)) return
      const index = state.cut
      dispatch({ type: 'cut', take })
      send(take, index, wav(segment, sampleRate))
    })
  }

  function settle(restore = false) {
    stopWork()
    if (restore) placer?.place('')
    placer?.done()
    placer = undefined
    set({ phase: 'idle' })
  }

  const unsubscribe = capture.onTake((sink, event) => {
    if (sink !== options.sink()) return
    if (event === 'recording') {
      settle()
      if (options.on() && options.mine()) begin()
    } else if (state.phase === 'recording') {
      if (event === 'cancelling' || options.sendsOnStop()) settle(true)
      else {
        stopSamples?.()
        stopSamples = undefined
        dispatch({ type: 'stop', take: state.take })
      }
    }
  })

  return {
    pendingAt: () => (transcribing(state) && !placer?.edited() ? placer?.at() : undefined),
    finish(text: string): 'placed' | 'edited' | 'off' {
      if (state.phase !== 'finalizing' || !placer) return 'off'
      state = stream(state, { type: 'final', take: state.take, text })
      const outcome = placer.edited() ? 'edited' : placer.place(streamed(state)) ? 'placed' : 'off'
      settle()
      return outcome
    },
    keep: () => settle(),
    dispose() {
      unsubscribe()
      settle(state.phase === 'recording' || state.phase === 'finalizing')
    },
  }
}
