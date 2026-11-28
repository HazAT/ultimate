import { expect, it, vi } from 'vitest'
import type { Samples, Sink, TakeEvent } from '../../capture.web.ts'
import { createStreaming } from '../../streaming.web.ts'

const RATE = 16_000
const chunk = (seconds: number, level: number) => new Float32Array(RATE * seconds).fill(level)

function fixture({ on = true, sendsOnStop = false } = {}) {
  const sink: Sink = { finish: async () => {} }
  const samples = new Set<Samples>()
  let takes: ((sink: Sink, event: TakeEvent) => void) | undefined
  const answers: { index: number; resolve: (text: string) => void }[] = []
  const segment = vi.fn<(take: string, index: number, audio: Blob) => Promise<string>>(
    (_take, index) =>
      new Promise<string>((resolve) => {
        answers.push({ index, resolve })
      }),
  )
  let draft = 'Note: '
  let placedAt: { before: string; placed: string; after: string } | undefined
  const place = () => {
    placedAt = { before: draft, placed: '', after: '' }
    return (text: string) => {
      const at = placedAt!
      if (draft !== at.before + at.placed + at.after) return false
      at.placed = text
      draft = at.before + text + at.after
      return true
    }
  }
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
      place,
      sendsOnStop: () => sendsOnStop,
      failed: () => {},
      segment,
    },
  )
  const feed = (seconds: number, level: number) => {
    for (const listener of samples) listener(chunk(seconds, level), RATE)
  }
  const say = () => {
    feed(1, 0.3)
    feed(0.8, 0)
  }
  return {
    streaming,
    segment,
    answers,
    say,
    feed,
    take: (event: TakeEvent) => takes?.(sink, event),
    draft: () => draft,
    edit: (next: string) => (draft = next),
    flush: () => new Promise<void>((resolve) => queueMicrotask(resolve)),
  }
}

it('cuts at each pause, fills words in by index, and the final pass replaces them', async () => {
  const test = fixture()
  test.take('recording')
  test.say()
  test.say()
  expect(test.segment.mock.calls.map(([, index, audio]) => [index, audio.type])).toEqual([
    [0, 'audio/wav'],
    [1, 'audio/wav'],
  ])
  test.answers[1].resolve('world.')
  await test.flush()
  expect(test.draft()).toBe('Note: world.')
  test.answers[0].resolve('Hello')
  await test.flush()
  expect(test.draft()).toBe('Note: Hello world.')
  test.take('stopping')
  expect(test.streaming.finish('Hello, world!')).toBe(true)
  expect(test.draft()).toBe('Note: Hello, world!')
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
  off.take('stopping')
  expect(off.streaming.finish('Inserted as before')).toBe(false)
  expect(off.draft()).toBe('Note: ')
})

it('stops placing once the user edits the streamed words, leaving the final text to insert', async () => {
  const test = fixture()
  test.take('recording')
  test.say()
  test.answers[0].resolve('helo')
  await test.flush()
  test.edit('Note: hello (fixed by hand)')
  test.say()
  test.answers[1].resolve('again')
  await test.flush()
  expect(test.draft()).toBe('Note: hello (fixed by hand)')
  test.take('stopping')
  expect(test.streaming.finish('helo again')).toBe(false)
})

it('a cancel, or a sink that sends on stop, takes the streamed words back out of the box', async () => {
  for (const [options, event] of [
    [{}, 'cancelling'],
    [{ sendsOnStop: true }, 'stopping'],
  ] as const) {
    const test = fixture(options)
    test.take('recording')
    test.say()
    test.answers[0].resolve('spoken')
    await test.flush()
    expect(test.draft()).toBe('Note: spoken')
    test.take(event)
    expect(test.draft()).toBe('Note: ')
    expect(test.streaming.finish('spoken')).toBe(false)
  }
})
