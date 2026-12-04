import { deadline } from '../../../lib/timers.shared.ts'
import type { Cancel } from '../../../lib/timers.shared.ts'
import { shellKeys } from '../sdk/actions.ts'
import { uiState } from '../sdk/client.ts'
import { isMacDesktop } from '../sdk/keys.ts'

const holdMs = 250

export function installModifierHint() {
  if (!isMacDesktop) return () => {}
  const root = document.documentElement
  let cancel: Cancel | undefined
  const clear = () => {
    cancel?.()
    cancel = undefined
    root.removeAttribute('data-mod-held')
  }
  const keydown = (event: KeyboardEvent) => {
    if (event.key === 'Meta' && event.repeat) return
    clear()
    if (event.key !== 'Meta' || event.ctrlKey || event.altKey || event.shiftKey) return
    if (uiState.get(shellKeys.modifierHints) === false) return
    cancel = deadline(holdMs, () => root.setAttribute('data-mod-held', ''))
  }
  const hidden = () => {
    if (document.hidden) clear()
  }
  const options = { capture: true, passive: true }
  window.addEventListener('keydown', keydown, options)
  for (const type of ['keyup', 'pointerdown', 'wheel', 'blur'] as const)
    window.addEventListener(type, clear, options)
  document.addEventListener('visibilitychange', hidden)
  return () => {
    clear()
    window.removeEventListener('keydown', keydown, options)
    for (const type of ['keyup', 'pointerdown', 'wheel', 'blur'] as const)
      window.removeEventListener(type, clear, options)
    document.removeEventListener('visibilitychange', hidden)
  }
}
