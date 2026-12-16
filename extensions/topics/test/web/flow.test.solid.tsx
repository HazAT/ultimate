import { settle } from '@ui-sdk/core/testing'
import { createAgent } from '@ui-sdk/solid/agent'
import { flush } from 'solid-js'
import type { EntryRecord } from '@earendil-works/pi-durable'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { parseConversationId } from '../../../../lib/ids.shared.ts'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { ExtensionName, ROOT } from '../../../../web/src/sdk/solid.ts'
import { ReplyCard } from '../../flow.solid.tsx'
import { TopicsDoc } from '../../refs.ts'
import type { TopicsState } from '../../refs.ts'

const harness = vi.hoisted(() => ({ sources: [] as FakeSource[] }))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const server = fakeSubscriptions(harness.sources)
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) =>
    server.handle(input as string, init) ?? Response.json({ ok: true })
  const store = createStore({
    eventSource: (url) => {
      const source = new FakeSource(url)
      harness.sources.push(source)
      return source
    },
    fetch,
  })
  return {
    api: createApi(store, { fetch }),
    store,
    uiState: createUiState(undefined),
    registry: createRegistry(),
    server,
  }
})

import * as client from '../../../../web/src/sdk/client.ts'

const { store, uiState, server } = client as typeof client & {
  server: ReturnType<typeof fakeSubscriptions>
}
const agent = createAgent()
const state: TopicsState = {
  kinds: ['feature', 'experiment'],
  topics: {
    'work-fold': {
      id: 'work-fold',
      name: 'Work fold',
      kind: 'feature',
      kindHistory: [{ kind: 'experiment', until: 1 }],
      thread: parseConversationId(87),
      members: [],
      movedAt: Date.now(),
      createdAt: 1,
    },
  },
}
const reply = {
  id: 140,
  conversationId: 44,
  kind: 'topics.reply',
  data: { topic: 'work-fold', thread: 87, entry: 139, text: 'Keep **counts** on a finished turn.' },
  model: [{ role: 'user', content: 'Reply from the area', timestamp: Date.now() }],
} as unknown as EntryRecord

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }))
  store.setUi({ dialogs: {} })
  store.start()
  harness.sources.at(-1)!.open()
})
afterEach(() => {
  store.stop()
  vi.unstubAllGlobals()
})

it('shows an area reply attributed to the area, and opens that area on the board', async () => {
  const view = renderSolid(() => (
    <ExtensionName value="topics">
      <ReplyCard core={null} entry={reply} />
    </ExtensionName>
  ))
  flush()
  await settle()
  server.of(ROOT)!.send('doc', { kind: TopicsDoc.kind, value: state })
  flush()
  await settle()
  const card = view.querySelector('[data-topic-reply="work-fold"]')!
  expect(card.querySelector('header')?.textContent).toContain('reply fromWork fold')
  expect(card.querySelector('[data-kind-change] s')?.textContent).toBe('experiment')
  expect(card.querySelector('strong')?.textContent).toBe('counts')
  const open = agent
    .snapshot()
    .find((entry) => !entry.offPage && entry.label === 'Open area Work fold')!
  const result = await agent.act({ steps: [{ ref: open.ref, action: 'press' }] })
  expect(result).toMatchObject({ ok: true })
  flush()
  await settle()
  expect(uiState.get('ext.topics.open')).toBe('work-fold')
  expect(uiState.get('shell.surface')).toBe('topics')
})
