import { settle } from '@ui-sdk/core/testing'
import { createAgent } from '@ui-sdk/solid/agent'
import { expect, it, vi } from 'vitest'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import type { ConversationId, EntryId } from '@earendil-works/pi-durable'
import type { Message } from '../../../messages/refs.ts'
import { closedItems, inboxItems, SELECTED } from '../../items.web.ts'
import { InboxSurface } from '../../surface.solid.tsx'

const harness = vi.hoisted(() => ({ messages: [] as Message[], shots: undefined as unknown }))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  return {
    store: createStore(),
    registry: createRegistry(),
    uiState: createUiState(undefined),
    api: { history: async () => ({ entries: [harness.shots] }) },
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
    return { all, entries: all, closed: () => closedItems(harness.messages) }
  },
}))

import { uiState } from '../../../../web/src/sdk/client.ts'
import { events } from '@/sdk/solid'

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

it('reads an answered question without moving the open item or offering to act on it', async () => {
  const asked: Message = {
    id: 7,
    from: 40 as ConversationId,
    to: 'user',
    text: '**Pick a colour**\n\nA long intro',
    at: 10,
    reply: true,
    state: 'answered',
    questions: [
      { text: 'Which colour?', kind: 'choice', options: [{ label: 'Red' }, { label: 'Blue' }] },
      { text: 'Which size?', kind: 'text' },
    ],
  }
  harness.messages = [
    asked,
    {
      ...asked,
      id: 8,
      from: 'user',
      to: 40 as ConversationId,
      re: 7,
      at: 20,
      questions: undefined,
      response: { answers: [{ question: 'Which colour?', answer: 'Blue' }], note: 'Dark, please' },
    },
  ]
  uiState.set('ext.board.filter', 'all')
  const saved = { key: 'todo:1', at: 1, open: true }
  uiState.set(SELECTED, saved)
  const container = renderSolid(() => <InboxSurface />)
  await settle()
  const pane = () => container.querySelector('[data-inbox-item]')!
  expect(container.querySelector('[data-inbox-row="7"]')).toBeNull()

  const press = async (ref: string) => {
    expect(await agent.act({ steps: [{ ref, action: 'press' }] })).toMatchObject({ ok: true })
    await settle()
  }
  await press('Answered questions · 1')
  expect(container.querySelector('[data-inbox-row="7"]')?.textContent).toContain(
    'Blue · Dark, please',
  )
  await press('Read Pick a colour (#7)')
  expect(pane().getAttribute('data-inbox-item')).toBe('7')
  for (const text of ['Which colour?', 'Blue', 'Skipped', 'Dark, please', 'A long intro'])
    expect(pane().textContent).toContain(text)
  expect(pane().querySelector('[data-questions-card], [data-inbox-actions], textarea')).toBeNull()
  expect(uiState.get(SELECTED)).toEqual(saved)

  for (const filter of ['todo', 'all']) {
    await agent.act({
      steps: [{ ref: 'Show in the inbox', action: 'setValue', args: [filter] }],
    })
    await settle()
    expect(pane().getAttribute('data-inbox-item')).toBe('todo:1')
  }

  await press('Read Pick a colour (#7)')
  expect(pane().getAttribute('data-inbox-item')).toBe('7')
  events.emit('inbox:open', { key: 'todo:1' })
  await settle()
  expect(pane().getAttribute('data-inbox-item')).toBe('todo:1')
})

it('steps through every image of the question it shows', async () => {
  harness.shots = {
    id: 9,
    conversationId: 40,
    kind: 'pi.tool-result',
    model: [
      {
        role: 'toolResult',
        content: ['AAAA', 'BBBB'].map((data) => ({ type: 'image', data, mimeType: 'image/png' })),
      },
    ],
  }
  const asked: Message = {
    id: 7,
    from: 40 as ConversationId,
    to: 'user',
    text: '**Pick a chart**\n\n![Chart](https://example.com/chart.png)',
    at: 10,
    reply: true,
    state: 'answered',
    images: { entry: 9 as EntryId, count: 2 },
    questions: [{ text: 'Which chart?', kind: 'text' }],
  }
  harness.messages = [
    asked,
    {
      ...asked,
      id: 8,
      from: 'user',
      to: 40 as ConversationId,
      re: 7,
      at: 20,
      images: undefined,
      questions: undefined,
      response: { answers: [{ question: 'Which chart?', answer: 'First' }] },
    },
  ]
  uiState.set('ext.board.filter', 'all')
  const container = renderSolid(() => <InboxSurface />)
  await settle()
  for (const ref of ['Answered questions · 1', 'Read Pick a chart (#7)']) {
    expect(await agent.act({ steps: [{ ref, action: 'press' }] })).toMatchObject({ ok: true })
    await settle()
  }
  container.querySelector<HTMLButtonElement>('[aria-label="Zoom Forwarded image 1"]')!.click()
  await settle()
  expect(document.querySelector('[role="dialog"][data-open]')?.textContent).toContain('2 / 3')
})
