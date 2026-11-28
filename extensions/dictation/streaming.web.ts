import { retryAfter } from '../../lib/timers.shared.ts'
import type { Samples, Sink, TakeEvent } from './capture.web.ts'
import { createSegmenter, wav } from './segmenter.web.ts'
import { stream, streamed } from './stream.web.ts'
import type { StreamEvent, StreamState } from './stream.web.ts'

const SEGMENT_ATTEMPTS = 6
const RETRY_MS = 1500

type Capture = {
  onSamples: (listener: Samples) => () => void
  onTake: (listener: (sink: Sink, event: TakeEvent) => void) => () => void
}

export function createStreaming(
  capture: Capture,
  options: {
    sink: () => Sink
    on: () => boolean
    pauseMs: () => number
    mine: () => boolean
    place: () => (text: string) => boolean
    sendsOnStop: () => boolean
    failed: (failure: unknown) => void
    segment: (take: string, index: number, audio: Blob) => Promise<string>
  },
) {
  let state: StreamState = { phase: 'idle' }
  let place: ((text: string) => boolean) | undefined
  let stopSamples: (() => void) | undefined
  const retries = new Set<() => void>()

  const dispatch = (event: StreamEvent) => {
    state = stream(state, event)
    if (place && !place(streamed(state))) place = undefined
  }
  const live = (take: string) =>
    (state.phase === 'recording' || state.phase === 'finalizing') && state.take === take

  function send(take: string, index: number, audio: Blob, attempt = 1) {
    void options.segment(take, index, audio).then(
      (text) => dispatch({ type: 'heard', take, index, text }),
      (failure: unknown) => {
        if (!live(take)) return
        if (attempt >= SEGMENT_ATTEMPTS) return options.failed(failure)
        const cancel = retryAfter(RETRY_MS * attempt, () => {
          retries.delete(cancel)
          if (live(take)) send(take, index, audio, attempt + 1)
        })
        retries.add(cancel)
        return undefined
      },
    )
  }

  function begin() {
    const take = crypto.randomUUID()
    place = options.place()
    dispatch({ type: 'start', take })
    let cut: ReturnType<typeof createSegmenter> | undefined
    stopSamples = capture.onSamples((chunk, sampleRate) => {
      cut ??= createSegmenter(sampleRate, options.pauseMs())
      const segment = cut(chunk)
      if (!segment || state.phase !== 'recording' || state.take !== take) return
      const index = state.cut
      dispatch({ type: 'cut', take })
      send(take, index, wav(segment, sampleRate))
    })
  }

  function settle(text?: string) {
    stopSamples?.()
    stopSamples = undefined
    for (const cancel of retries) cancel()
    retries.clear()
    if (text !== undefined) place?.(text)
    place = undefined
    state = { phase: 'idle' }
  }

  const unsubscribe = capture.onTake((sink, event) => {
    if (sink !== options.sink()) return
    if (event === 'recording') {
      settle()
      if (options.on() && options.mine()) begin()
    } else if (state.phase === 'recording') {
      if (event === 'cancelling' || options.sendsOnStop()) settle('')
      else {
        stopSamples?.()
        stopSamples = undefined
        dispatch({ type: 'stop', take: state.take })
      }
    }
  })

  return {
    streaming: () => state.phase === 'finalizing',
    finish(text: string) {
      if (state.phase !== 'finalizing') return false
      dispatch({ type: 'final', take: state.take, text })
      const placed = place !== undefined
      settle()
      return placed
    },
    keep: () => settle(),
    dispose() {
      unsubscribe()
      settle()
    },
  }
}
