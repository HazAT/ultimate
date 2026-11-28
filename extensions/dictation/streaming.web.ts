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

export function createStreaming(
  capture: Capture,
  options: {
    sink: () => Sink
    on: () => boolean
    pauseMs: () => number
    mine: () => boolean
    preview: (words: { text: string; pending: boolean } | undefined) => void
    endsOnStop: () => boolean
    failed: (failure: unknown) => void
    segment: (take: string, index: number, audio: Blob) => Promise<string>
  },
) {
  let state: StreamState = { phase: 'idle' }
  let owner: Sink | undefined
  let stopSamples: (() => void) | undefined
  const retries = new Set<() => void>()

  const show = () =>
    options.preview(
      state.phase === 'idle' ? undefined : { text: streamed(state), pending: transcribing(state) },
    )
  const dispatch = (event: StreamEvent) => {
    state = stream(state, event)
    show()
  }
  const live = (take: string) =>
    (state.phase === 'recording' || state.phase === 'finalizing') && state.take === take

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

  function stopSampling() {
    stopSamples?.()
    stopSamples = undefined
  }

  function end() {
    stopSampling()
    for (const cancel of retries) cancel()
    retries.clear()
    owner = undefined
    state = { phase: 'idle' }
    show()
  }

  function begin(sink: Sink) {
    const take = crypto.randomUUID()
    owner = sink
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

  const unsubscribe = capture.onTake((sink, event) => {
    if (event === 'recording') {
      if (sink !== options.sink()) return
      end()
      if (options.on() && options.mine()) begin(sink)
    } else if (sink !== owner) return
    else if (event === 'cancelling' || options.endsOnStop()) end()
    else if (state.phase === 'recording') {
      stopSampling()
      dispatch({ type: 'stop', take: state.take })
    }
  })

  return {
    streaming: () => state.phase === 'recording',
    end,
    owner: () => owner,
    dispose() {
      unsubscribe()
      end()
    },
  }
}
