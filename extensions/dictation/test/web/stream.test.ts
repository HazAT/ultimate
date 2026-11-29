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
  const filled = stream(state, { type: 'heard', take, index: 1, text: ' second ' })
  expect(streamed(filled)).toBe('First, second third.')
  expect(transcribing(filled)).toBe(false)
})

it('an empty segment adds nothing, and a stopped take is still transcribing', () => {
  const state = run(
    { type: 'start', take },
    { type: 'cut', take },
    { type: 'cut', take },
    { type: 'heard', take, index: 0, text: '' },
    { type: 'heard', take, index: 1, text: 'only this' },
    { type: 'stop', take },
  )
  expect(streamed(state)).toBe('only this')
  expect(transcribing(state)).toBe(true)
})

it('ignores events of an earlier take', () => {
  const state = run(
    { type: 'start', take: 'old' },
    { type: 'start', take },
    { type: 'heard', take: 'old', index: 0, text: 'stale' },
  )
  expect(streamed(state)).toBe('')
})
