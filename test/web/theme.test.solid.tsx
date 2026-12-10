import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { createMemo, createRoot, flush } from 'solid-js'
import { beforeEach, expect, it, vi } from 'vitest'

const device = { dark: true, listener: undefined as (() => void) | undefined }
vi.stubGlobal('matchMedia', () => ({
  get matches() {
    return device.dark
  },
  addEventListener: (_: string, listener: () => void) => {
    device.listener = listener
  },
}))

const { applyTheme, resolveTheme, storedTheme } = await import('../../web/src/sdk/theme.ts')

const prepaint = /<script>\s*(\/\/ Before the app loads[\s\S]*?)<\/script>/.exec(
  readFileSync(join(process.cwd(), 'web/index.html'), 'utf8'),
)![1]

const meta = document.head.appendChild(document.createElement('meta'))
meta.name = 'theme-color'

beforeEach(() => {
  localStorage.clear()
  document.documentElement.classList.add('dark')
  meta.content = '#0e0e10'
})

function appearance() {
  const dark = document.documentElement.classList.contains('dark')
  expect(meta.content).toBe(dark ? '#0e0e10' : '#f2f3f5')
  return dark ? 'dark' : 'light'
}

it.each([
  [null, true, 'dark', 'light'],
  [null, false, 'light', 'dark'],
  ['light', true, 'light', 'light'],
  ['dark', false, 'dark', 'dark'],
] as const)(
  'paints stored %s with a dark device %s as %s first, then %s after the device switches',
  (stored, dark, first, switched) => {
    if (stored) localStorage.setItem('ultimate.theme', stored)
    device.dark = dark
    const preference = storedTheme()
    expect(preference).toBe(stored ?? 'system')
    runInNewContext(prepaint, { localStorage, matchMedia, document })
    expect(appearance()).toBe(first)

    applyTheme(preference)
    expect(appearance()).toBe(first)
    device.dark = !dark
    device.listener?.()
    expect(appearance()).toBe(switched)
    expect(localStorage.getItem('ultimate.theme')).toBe(preference)
  },
)

it('updates a reader of the system appearance when the device switches', () => {
  device.dark = false
  const theme = createRoot(() => createMemo(() => resolveTheme('system')))
  expect(theme()).toBe('light')
  device.dark = true
  device.listener!()
  flush()
  expect(theme()).toBe('dark')
})
