import { settle } from '@ui-sdk/core/testing'
import { createAgent } from '@ui-sdk/solid/agent'
import { flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { store } from '../../../../web/src/sdk/client.ts'

vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  return { store: createStore(), uiState: createUiState(undefined) }
})
// A browser that has Menlo and Avenir Next: every other family measures as its generic fallback.
const has = ['Menlo', "'Avenir Next'"]
HTMLCanvasElement.prototype.getContext = function () {
  return {
    font: '',
    measureText(this: { font: string }) {
      return { width: has.some((family) => this.font.includes(`${family},`)) ? 2 : 1 }
    },
  }
} as unknown as HTMLCanvasElement['getContext']
localStorage.setItem('ultimate.font.mono', 'Menlo')

const { FontPicker, fonts, fontsDialog } = await import('../../web.solid.tsx')
const root = document.documentElement.style
const agent = createAgent()
const ref = (label: string) => agent.snapshot().find((item) => item.label === label)!.ref

it('applies the kept fonts on load, lists only installed fonts, previews, keeps and restores', async () => {
  expect(root.getPropertyValue('--font-mono')).toBe('Menlo, monospace')
  expect(root.getPropertyValue('--default-mono-font-feature-settings')).toBe("'liga' 0, 'calt' 0")
  expect(root.getPropertyValue('--font-sans')).toBe('')

  store.setUi({ dialogs: { [fontsDialog]: true } })
  renderSolid(() => <FontPicker />)
  await settle()
  const rows = [...document.querySelectorAll('[role="option"]')].map((row) => row.textContent)
  expect(rows.map((row) => row?.replace(/(The quick|const x).*/, ''))).toEqual([
    'Inter (default)',
    'System',
    'Avenir Next',
    'Default',
    'Menlo',
  ])

  const list = ref('Find a font')
  await agent.act({ steps: [{ ref: list, action: 'setValue', args: ['sans:Avenir Next'] }] })
  flush()
  expect(root.getPropertyValue('--font-sans')).toBe("'Avenir Next', sans-serif")
  store.setUi({ dialogs: { [fontsDialog]: false } })
  flush()
  await settle()
  expect(root.getPropertyValue('--font-sans')).toBe('')

  store.setUi({ dialogs: { [fontsDialog]: true } })
  await settle()
  await agent.act({ steps: [{ ref: list, action: 'run', args: ['sans:System'] }] })
  await agent.act({ steps: [{ ref: list, action: 'run', args: ['mono:Default'] }] })
  flush()
  expect(root.getPropertyValue('--font-sans')).toBe('system-ui, -apple-system, sans-serif')
  expect(root.getPropertyValue('--font-mono')).toBe('')
  expect(root.getPropertyValue('--default-mono-font-feature-settings')).toBe('')
  expect(localStorage.getItem('ultimate.font.sans')).toBe('System')
  expect(localStorage.getItem('ultimate.font.mono')).toBeNull()
})

it('offers no serif interface font, not even as a fallback', () => {
  const stacks = fonts.sans.flatMap((font) => (font.stack ? [font.stack] : []))
  expect(stacks.every((stack) => stack.endsWith('sans-serif'))).toBe(true)
  expect(stacks.join(',').replaceAll('sans-serif', '')).not.toMatch(/serif/)
})
