import { settle } from '@ui-sdk/core/testing'
import { createAgent } from '@ui-sdk/solid/agent'
import { expect, it, vi } from 'vitest'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { inboxItems } from '../../items.web.ts'
import { InboxSurface } from '../../surface.solid.tsx'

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
vi.mock('@/sdk/solid', async (importOriginal) => {
  const sdk = await importOriginal<typeof import('@/sdk/solid')>()
  return { ...sdk, Header: () => null, Sidebar: () => null, useViewport: () => () => 'desktop' }
})
vi.mock('../../ui.solid.tsx', () => ({
  Waiting: () => {
    const all = () =>
      inboxItems([], [], [{ id: 1, kind: 'todo', text: 'Water plants', owner: 'user', at: 1 }])
    return { all, entries: all, messages: () => [] }
  },
}))

const agent = createAgent()

it('keeps the desktop list beside the empty state when switching to an empty filter', async () => {
  const container = renderSolid(() => <InboxSurface />)
  await settle()
  const list = container.querySelector('[data-inbox-list]')!
  expect(list.textContent).toContain('Water plants')
  const result = await agent.act({
    steps: [{ ref: 'Show in the inbox', action: 'setValue', args: ['question'] }],
  })
  expect(result.ok).toBe(true)
  await settle()
  expect(container.querySelector('[data-inbox-list]')).toBe(list)
  expect(list.textContent).toBe('')
  expect(container.querySelector('[data-inbox-zero]')?.textContent).toContain('No open questions')
})
