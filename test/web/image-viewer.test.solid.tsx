import { settle } from '@ui-sdk/core/testing'
import { createAgent } from '@ui-sdk/solid/agent'
import { flush } from 'solid-js'
import { expect, it, vi } from 'vitest'

vi.mock('../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../web/src/sdk/store.ts')
  const { createUiState } = await import('../../web/src/sdk/ui-state.ts')
  return {
    store: createStore(),
    uiState: createUiState(undefined),
    api: {},
    registry: { getSnapshot: () => [], subscribe: () => () => {} },
  }
})

import { ToolImages } from '../../web/src/components/ai/tool.solid.tsx'
import { Markdown } from '../../web/src/components/markdown/markdown.solid.tsx'
import { expectDistinctAgentNames } from './agent-names.ts'
import { renderSolid } from './solid-dom-setup.ts'

const agent = createAgent()

async function press(label: string | RegExp) {
  const ref = agent
    .snapshot()
    .find(
      (entry) =>
        !entry.offPage &&
        (typeof label === 'string' ? entry.label === label : label.test(entry.label ?? '')),
    )?.ref
  expect(ref).toBeDefined()
  expect((await agent.act({ steps: [{ ref: ref!, action: 'press' }] })).ok).toBe(true)
  flush()
  await settle()
}

const viewer = () => document.querySelector<HTMLElement>('[role="dialog"][data-open]')
const shownSrc = () => viewer()?.querySelector('img')?.getAttribute('src')

it('steps through the images of one message in page order, by button and arrow key', async () => {
  renderSolid(() => (
    <div data-entry-id="7">
      <ToolImages
        images={[
          { data: 'AAAA', mimeType: 'image/png' },
          { data: 'BBBB', mimeType: 'image/jpeg' },
        ]}
      />
      <Markdown text="![Chart](https://example.com/chart.png)" />
    </div>
  ))
  await settle()

  await press('Zoom Tool result image 2')
  expect(shownSrc()).toBe('data:image/jpeg;base64,BBBB')
  expect(viewer()?.textContent).toContain('2 / 3')
  await expectDistinctAgentNames(agent)

  await press('Next image')
  expect(shownSrc()).toBe('https://example.com/chart.png')
  expect(viewer()?.querySelector('button[aria-label="Next image"]')?.hasAttribute('disabled')).toBe(
    true,
  )

  viewer()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
  flush()
  expect(shownSrc()).toBe('data:image/jpeg;base64,BBBB')

  await press('Close image viewer')
  expect(viewer()).toBeNull()
})

it('registers one window keydown listener while open so arrow keys step once', async () => {
  const addListener = vi.spyOn(window, 'addEventListener')
  try {
    renderSolid(() => (
      <div data-entry-id="9">
        <ToolImages
          images={[
            { data: 'AAAA', mimeType: 'image/png' },
            { data: 'BBBB', mimeType: 'image/jpeg' },
            { data: 'CCCC', mimeType: 'image/png' },
          ]}
        />
      </div>
    ))
    await settle()

    addListener.mockClear()
    await press('Zoom Tool result image 1')
    expect(shownSrc()).toBe('data:image/png;base64,AAAA')

    const keydownListeners = addListener.mock.calls.filter(([type]) => type === 'keydown')
    expect(keydownListeners).toHaveLength(1)
  } finally {
    addListener.mockRestore()
  }
})

it('asks before opening a remote image in a new tab', async () => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null)
  renderSolid(() => (
    <div data-entry-id="8">
      <Markdown text="![Chart](https://example.com/chart.png) ![Other](https://example.com/other.png)" />
    </div>
  ))
  await settle()

  await press(/^Zoom Chart/)
  await press('Open image in new tab')
  expect(open).not.toHaveBeenCalled()
  const text = document.body.textContent
  expect(text).toContain('Open external link?')
  expect(text).toContain('https://example.com/chart.png')
  await expectDistinctAgentNames(agent)

  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
  flush()
  expect(shownSrc()).toBe('https://example.com/chart.png')
  expect(document.body.textContent).toContain('Open external link?')

  await press('Open link')
  expect(open).toHaveBeenCalledWith(
    'https://example.com/chart.png',
    '_blank',
    'noopener,noreferrer',
  )
  open.mockRestore()
})
