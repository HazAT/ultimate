import { flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'

vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  return {
    store: createStore(),
    registry: createRegistry(),
    uiState: createUiState(undefined),
    api: {},
  }
})

import { uiState } from '../../../../web/src/sdk/client.ts'
import { events } from '../../../../web/src/sdk/solid.ts'
import { LinkOverlay } from '../../chrome.solid.tsx'
import { FILTER, SELECTED } from '../../items.web.ts'
import type { Entry } from '../../items.web.ts'

it('keeps question deep links on For you, preserves matching filters, and honors explicit filter links', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {} }))
  const ultimateTodo: Entry = {
    key: 'todo:5',
    at: 50,
    own: { id: 5, kind: 'todo', owner: 'ultimate', text: 'Run checks', at: 50 },
  }
  uiState.receive({ [FILTER]: 'todo' })
  renderSolid(() => <LinkOverlay entries={[ultimateTodo]} />)
  flush()

  events.emit('inbox:open', { message: 7 })
  flush()
  expect(uiState.get(FILTER)).toBe('all')
  expect(uiState.get(SELECTED)).toMatchObject({ key: 'message:7' })

  uiState.set(FILTER, 'question')
  flush()
  events.emit('inbox:open', { message: 8 })
  flush()
  expect(uiState.get(FILTER)).toBe('question')
  expect(uiState.get(SELECTED)).toMatchObject({ key: 'message:8' })

  events.emit('inbox:open', { key: 'ext:9' })
  flush()
  expect(uiState.get(FILTER)).toBe('all')
  expect(uiState.get(SELECTED)).toMatchObject({ key: 'ext:9' })

  events.emit('inbox:open', { key: 'todo:5' })
  flush()
  expect(uiState.get(FILTER)).toBe('todo')
  expect(uiState.get(SELECTED)).toMatchObject({ key: 'todo:5' })

  uiState.set(FILTER, 'todo')
  flush()
  events.emit('inbox:open', { filter: 'question' })
  flush()
  expect(uiState.get(FILTER)).toBe('question')
})
