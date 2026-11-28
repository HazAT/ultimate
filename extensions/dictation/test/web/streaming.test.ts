import { expect, it, vi } from 'vitest'
import type { Samples, Sink, TakeEvent } from '../../capture.web.ts'
import { createStreaming } from '../../streaming.web.ts'

const RATE = 16_000
const chunk = (seconds: number, level: number) => new Float32Array(RATE * seconds).fill(level)

function fixture({ on = true, endsOnStop = false } = {}) {
  let sink: Sink = { finish: async () => {} }
  const samples = new Set<Samples>()
  let takes: ((sink: Sink, event: TakeEvent) => void) | undefined
  const answers: { index: number; resolve: (text: string) => void }[] = []
  const segment = vi.fn<(take: string, index: number, audio: Blob) => Promise<string>>(
    (_take, index) =>
      new Promise<string>((resolve) => {
        answers.push({ index, resolve })
      }),
  )
  let shown: { text: string; pending: boolean } | undefined
  const streaming = createStreaming(
    {
      onSamples: (listener) => {
        samples.add(listener)
        return () => void samples.delete(listener)
      },
      onTake: (listener) => {
        takes = listener
        return () => (takes = undefined)
      },
    },
    {
      sink: () => sink,
      on: () => on,
      pauseMs: () => 700,
      mine: () => true,
      preview: (words) => (shown = words),
      endsOnStop: () => endsOnStop,
      failed: () => {},
      segment,
    },
  )
  const feed = (seconds: number, level: number) => {
    for (const listener of samples) listener(chunk(seconds, level), RATE)
  }
  return {
    streaming,
    segment,
    answers,
    feed,
    say: () => {
      feed(1, 0.3)
      feed(0.8, 0)
    },
    take: (event: TakeEvent, from = sink) => takes?.(from, event),
    switchSink: () => {
      const previous = sink
      sink = { finish: async () => {} }
      return previous
    },
    shown: () => shown,
    flush: () => new Promise<void>((resolve) => queueMicrotask(resolve)),
  }
}

it('cuts at each pause and previews the words in order, pending until each arrives', async () => {
  const test = fixture()
  test.take('recording')
  test.say()
  test.say()
  expect(test.segment.mock.calls.map(([, index, audio]) => [index, audio.type])).toEqual([
    [0, 'audio/wav'],
    [1, 'audio/wav'],
  ])
  expect(test.shown()).toEqual({ text: '', pending: true })
  test.answers[1].resolve('world.')
  await test.flush()
  expect(test.shown()).toEqual({ text: 'world.', pending: true })
  test.answers[0].resolve('Hello')
  await test.flush()
  expect(test.shown()).toEqual({ text: 'Hello world.', pending: false })
  test.take('stopping')
  expect(test.shown()).toEqual({ text: 'Hello world.', pending: true })
  test.streaming.end()
  expect(test.shown()).toBeUndefined()
})

it('sends nothing for a pause without speech, and nothing at all with the toggle off', () => {
  const quiet = fixture()
  quiet.take('recording')
  quiet.feed(3, 0)
  expect(quiet.segment).not.toHaveBeenCalled()

  const off = fixture({ on: false })
  off.take('recording')
  off.say()
  expect(off.segment).not.toHaveBeenCalled()
  expect(off.shown()).toBeUndefined()
})

it('after the box switches sinks mid-take, a later recording sends no segment under the first take', () => {
  const test = fixture()
  test.take('recording')
  test.say()
  const first = test.segment.mock.calls[0][0]
  const previous = test.switchSink()
  test.take('cancelling', previous)
  test.take('recording', { finish: async () => {} })
  test.say()
  test.say()
  const later = test.segment.mock.calls.slice(1).map(([take]) => take)
  expect(later).not.toContain(first)
})

it('a cancel, or a stop of a sink that sends its own turn, clears the preview for good', async () => {
  for (const [options, event] of [
    [{}, 'cancelling'],
    [{ endsOnStop: true }, 'stopping'],
  ] as const) {
    const test = fixture(options)
    test.take('recording')
    test.say()
    test.take(event)
    expect(test.shown()).toBeUndefined()
    test.answers[0].resolve('late')
    await test.flush()
    expect(test.shown()).toBeUndefined()
  }
})
