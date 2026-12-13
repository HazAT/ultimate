import { debounce } from '../../../lib/timers.shared.ts'

export const stillAfterMs = 60_000
const inputs = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart'] as const

export function installStill() {
  const root = document.documentElement
  const settle = () => root.setAttribute('data-still', '')
  const quiet = debounce(stillAfterMs, settle)
  const moved = () => {
    root.removeAttribute('data-still')
    quiet()
  }
  const blurred = () => {
    quiet.cancel()
    settle()
  }
  const options = { capture: true, passive: true }
  for (const type of inputs) window.addEventListener(type, moved, options)
  window.addEventListener('focus', moved)
  window.addEventListener('blur', blurred)
  if (document.hasFocus()) moved()
  else settle()
  return () => {
    quiet.cancel()
    root.removeAttribute('data-still')
    for (const type of inputs) window.removeEventListener(type, moved, options)
    window.removeEventListener('focus', moved)
    window.removeEventListener('blur', blurred)
  }
}
