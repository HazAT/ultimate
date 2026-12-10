import { createSignal } from 'solid-js'

/**
 * How this browser looks. `system` follows the device's own appearance, live; `light` and `dark` are explicit choices
 * that never move on their own. The preference is this browser's, kept in `localStorage`, and applies as the `dark`
 * class on the page (the script in web/index.html paints a load from it before modules run).
 */
export type ThemePreference = 'system' | 'light' | 'dark'

let query: MediaQueryList | undefined
let applied: ThemePreference | undefined
const [deviceChanges, deviceChanged] = createSignal(0)

function device() {
  if (query) return query
  query = matchMedia('(prefers-color-scheme: dark)')
  query.addEventListener('change', () => {
    deviceChanged((count) => count + 1)
    if (applied === 'system') paint('system')
  })
  return query
}

export function storedTheme(): ThemePreference {
  const stored = localStorage.getItem('ultimate.theme')
  return stored === 'light' || stored === 'dark' ? stored : 'system'
}

/** The appearance on screen: the device's while on `system` (tracked in a Solid scope), otherwise the explicit choice. */
export function resolveTheme(preference: ThemePreference): 'light' | 'dark' {
  if (preference !== 'system') return preference
  deviceChanges()
  return device().matches ? 'dark' : 'light'
}

function paint(preference: ThemePreference) {
  const theme = resolveTheme(preference)
  document.documentElement.classList.toggle('dark', theme === 'dark')
  document
    .querySelector('meta[name=theme-color]')
    ?.setAttribute('content', theme === 'dark' ? '#0e0e10' : '#f2f3f5')
}

export function applyTheme(preference: ThemePreference) {
  applied = preference
  localStorage.setItem('ultimate.theme', preference)
  paint(preference)
}
