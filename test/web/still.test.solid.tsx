import { afterEach, expect, it, vi } from 'vitest'
import { installStill, stillAfterMs } from '../../web/src/app/still.ts'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const still = () => document.documentElement.hasAttribute('data-still')

it('rests animations after a minute without input or when the window loses focus, and wakes them on input', ({
  onTestFinished,
}) => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  vi.useFakeTimers()
  onTestFinished(installStill())
  expect(still()).toBe(false)

  vi.advanceTimersByTime(stillAfterMs - 1)
  window.dispatchEvent(new PointerEvent('pointermove'))
  vi.advanceTimersByTime(stillAfterMs - 1)
  expect(still()).toBe(false)
  vi.advanceTimersByTime(1)
  expect(still()).toBe(true)

  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j' }))
  expect(still()).toBe(false)

  const input = document.body.appendChild(document.createElement('input'))
  onTestFinished(() => input.remove())
  input.focus()
  input.blur()
  expect(still()).toBe(false)

  window.dispatchEvent(new FocusEvent('blur'))
  expect(still()).toBe(true)
  window.dispatchEvent(new FocusEvent('focus'))
  expect(still()).toBe(false)
})

it('starts at rest in a window that opens without focus', ({ onTestFinished }) => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(false)
  onTestFinished(installStill())
  expect(still()).toBe(true)
})
