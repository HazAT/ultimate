import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

async function install(platform: string, touchPoints = 0) {
  vi.resetModules()
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform)
  Object.defineProperty(navigator, 'maxTouchPoints', { value: touchPoints, configurable: true })
  const { installModifierHint } = await import('../../web/src/app/modifier-hint.ts')
  const { uiState } = await import('../../web/src/sdk/client.ts')
  vi.useFakeTimers()
  return { uninstall: installModifierHint(), uiState }
}

const held = () => document.documentElement.hasAttribute('data-mod-held')
const fire = (
  type: string,
  key: string,
  init: KeyboardEventInit = {},
  target: EventTarget = window,
) => target.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true, metaKey: true, ...init }))
const holdMeta = () => {
  fire('keydown', 'Meta')
  vi.advanceTimersByTime(250)
}

it('shows the caps after ⌘ is held alone for 250 ms, and clears them on anything else', async ({
  onTestFinished,
}) => {
  const { uninstall } = await install('MacIntel')
  onTestFinished(uninstall)

  fire('keydown', 'Meta')
  vi.advanceTimersByTime(249)
  expect(held()).toBe(false)
  vi.advanceTimersByTime(1)
  expect(held()).toBe(true)
  fire('keydown', 'Meta', { repeat: true })
  expect(held()).toBe(true)

  fire('keydown', '2')
  expect(held()).toBe(false)

  fire('keydown', 'Meta')
  fire('keydown', 'c')
  vi.advanceTimersByTime(250)
  expect(held()).toBe(false)

  fire('keydown', 'Meta', { shiftKey: true })
  vi.advanceTimersByTime(250)
  expect(held()).toBe(false)

  for (const clear of [
    () => fire('keyup', 'Meta', { metaKey: false }),
    () => window.dispatchEvent(new Event('pointerdown')),
    () => window.dispatchEvent(new Event('wheel')),
    () => window.dispatchEvent(new Event('blur')),
  ]) {
    holdMeta()
    expect(held()).toBe(true)
    clear()
    expect(held()).toBe(false)
  }

  holdMeta()
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  document.dispatchEvent(new Event('visibilitychange'))
  expect(held()).toBe(false)
})

it('arms in a focused composer, but never when turned off, off macOS or on an iPad', async ({
  onTestFinished,
}) => {
  const { uninstall, uiState } = await install('MacIntel')
  onTestFinished(uninstall)
  const field = document.body.appendChild(document.createElement('textarea'))
  field.focus()
  fire('keydown', 'Meta', {}, field)
  vi.advanceTimersByTime(250)
  expect(held()).toBe(true)
  fire('keydown', 'v', {}, field)
  expect(held()).toBe(false)
  field.blur()

  uiState.set('shell.modifierHints', false)
  holdMeta()
  expect(held()).toBe(false)
  uiState.delete('shell.modifierHints')
  holdMeta()
  expect(held()).toBe(true)
  uninstall()
  expect(held()).toBe(false)

  const off = await install('Win32')
  onTestFinished(off.uninstall)
  fire('keydown', 'Control', { metaKey: false, ctrlKey: true })
  holdMeta()
  expect(held()).toBe(false)

  const iPad = await install('MacIntel', 5)
  onTestFinished(iPad.uninstall)
  holdMeta()
  expect(held()).toBe(false)
})
