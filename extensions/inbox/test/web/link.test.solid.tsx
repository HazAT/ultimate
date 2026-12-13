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

it('shows the linked question and Show open questions under Questions, whatever filter was saved', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {} }))
  uiState.receive({ [FILTER]: 'todo' })
  renderSolid(() => <LinkOverlay entries={[]} />)
  flush()
  events.emit('inbox:open', { message: 7 })
  flush()
  expect(uiState.get(FILTER)).toBe('question')
  expect(uiState.get(SELECTED)).toMatchObject({ key: 'message:7' })
  uiState.receive({ [FILTER]: 'todo' })
  events.emit('inbox:open', { filter: 'question' })
  flush()
  expect(uiState.get(FILTER)).toBe('question')
})

it('opens a source’s question from ?inbox=<source key> under Questions', () => {
  history.replaceState(null, '', '/?inbox=career%2Fmessage%3A12')
  uiState.receive({ [FILTER]: 'todo' })
  renderSolid(() => <LinkOverlay entries={[{ key: 'career/message:12', at: 40, urgent: true }]} />)
  flush()
  expect(uiState.get(FILTER)).toBe('question')
  expect(uiState.get(SELECTED)).toEqual({
    key: 'career/message:12',
    at: 40,
    urgent: true,
    open: true,
  })
  expect(location.search).toBe('')
})
