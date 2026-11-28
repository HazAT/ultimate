import { expect, it } from 'vitest'
import { stream, streamed, transcribing } from '../../stream.web.ts'
import type { StreamEvent, StreamState } from '../../stream.web.ts'

const take = 'take-1'
const run = (...events: StreamEvent[]) => events.reduce<StreamState>(stream, { phase: 'idle' })

it('places segments by index, so a slow one fills in at its spot', () => {
  const state = run(
    { type: 'start', take },
    { type: 'cut', take },
    { type: 'cut', take },
    { type: 'cut', take },
    { type: 'heard', take, index: 2, text: 'third.' },
    { type: 'heard', take, index: 0, text: 'First,' },
  )
  expect(streamed(state)).toBe('First, third.')
  expect(transcribing(state)).toBe(true)
  expect(streamed(stream(state, { type: 'heard', take, index: 1, text: ' second ' }))).toBe(
    'First, second third.',
  )
  expect(transcribing(stream(state, { type: 'heard', take, index: 1, text: '' }))).toBe(false)
})

it('the final pass replaces the streamed text, and a segment landing after it changes nothing', () => {
  const stopped = run(
    { type: 'start', take },
    { type: 'cut', take },
    { type: 'heard', take, index: 0, text: 'helo wrld' },
    { type: 'stop', take },
  )
  expect(stopped.phase).toBe('finalizing')
  const done = stream(stopped, { type: 'final', take, text: 'Hello world.' })
  expect(done).toEqual({ phase: 'done', take, text: 'Hello world.' })
  expect(stream(done, { type: 'heard', take, index: 1, text: 'late' })).toBe(done)
})

it('an empty segment adds nothing, and an empty final pass keeps what streamed', () => {
  const state = run(
    { type: 'start', take },
    { type: 'heard', take, index: 0, text: '' },
    { type: 'heard', take, index: 1, text: 'only this' },
    { type: 'stop', take },
  )
  expect(streamed(state)).toBe('only this')
  expect(streamed(stream(state, { type: 'final', take, text: '  ' }))).toBe('only this')
})

it('ignores events of an earlier take', () => {
  const state = run(
    { type: 'start', take: 'old' },
    { type: 'start', take },
    { type: 'heard', take: 'old', index: 0, text: 'stale' },
  )
  expect(streamed(state)).toBe('')
})
