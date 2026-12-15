import { settle } from '@ui-sdk/core/testing'
import { createAgent } from '@ui-sdk/solid/agent'
import { flush } from 'solid-js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { parseConversationId } from '../../../../lib/ids.shared.ts'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { ExtensionName, ROOT } from '../../../../web/src/sdk/solid.ts'
import { BoardView } from '../../surface.solid.tsx'
import { TopicsDoc } from '../../refs.ts'
import type { Topic, TopicsState } from '../../refs.ts'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  action: vi.fn<(path: string, args: unknown, source: string | null) => void>(),
}))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const server = fakeSubscriptions(harness.sources)
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = input as string
    const subscription = server.handle(path, init)
    if (subscription) return subscription
    const { args } = JSON.parse(init!.body as string) as { args: unknown }
    harness.action(path, args, new Headers(init?.headers).get('x-ultimate-source'))
    return Response.json({ result: { id: 'release-notes', thread: 90 } })
  }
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

const { store, server } = client as typeof client & {
  server: ReturnType<typeof fakeSubscriptions>
}
const agent = createAgent()
const now = Date.now()
const hour = 60 * 60_000
const topic = (
  id: string,
  name: string,
  kind: string,
  movedAt: number,
  rest: Partial<Topic> = {},
) =>
  ({
    id,
    name,
    kind,
    kindHistory: [],
    thread: parseConversationId(10),
    members: [],
    movedAt,
    createdAt: movedAt,
    ...rest,
  }) satisfies Topic
const topics: Record<string, Topic> = {
  'work-fold': topic('work-fold', 'Work fold', 'feature', now - 2 * hour, {
    kindHistory: [{ kind: 'experiment', until: now - 3 * hour }],
    summary: 'Folds a turn into one quiet line.',
  }),
  'voice-notes': topic('voice-notes', 'Voice notes', 'idea', now - 30 * 24 * hour),
  flicker: topic('flicker', 'Sidebar flicker', 'bug', now - hour),
  'release-cadence': topic('release-cadence', 'Release cadence', 'feature', now - 40 * 24 * hour),
}
const state: TopicsState = { kinds: ['feature', 'idea', 'bug'], topics }
const control = (name: string) =>
  agent.snapshot().find((entry) => !entry.offPage && entry.label === name)

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }))
  harness.action.mockClear()
  store.start()
  harness.sources.at(-1)!.open()
})
afterEach(() => {
  store.stop()
  vi.unstubAllGlobals()
})

async function mount() {
  const view = renderSolid(() => (
    <ExtensionName value="topics">
      <BoardView />
    </ExtensionName>
  ))
  flush()
  await settle()
  server.of(ROOT)!.send('doc', { kind: TopicsDoc.kind, value: state })
  flush()
  await settle()
  return view
}

it('lists what moved this week first, each band grouped by kind in the kinds order, with kind changes', async () => {
  const view = await mount()
  const bands = [...view.querySelectorAll('[data-topics-band]')].map((band) => ({
    band: band.getAttribute('data-topics-band'),
    kinds: [...band.querySelectorAll('[data-topics-kind]')].map((group) => ({
      kind: group.getAttribute('data-topics-kind'),
      topics: [...group.querySelectorAll('[data-topic]')].map((row) =>
        row.getAttribute('data-topic'),
      ),
    })),
  }))
  expect(bands).toEqual([
    {
      band: 'This week',
      kinds: [
        { kind: 'feature', topics: ['work-fold'] },
        { kind: 'bug', topics: ['flicker'] },
      ],
    },
    {
      band: 'Earlier',
      kinds: [
        { kind: 'feature', topics: ['release-cadence'] },
        { kind: 'idea', topics: ['voice-notes'] },
      ],
    },
  ])
  const change = view.querySelector('[data-topic="work-fold"] [data-kind-change]')!
  expect(change.querySelector('s')?.textContent).toBe('experiment')
  expect(change.textContent).toBe('experiment→feature')
  expect(view.querySelector('[data-topic="work-fold"]')?.textContent).toContain(
    'Folds a turn into one quiet line.',
  )
})

it('creates a topic of a typed new kind through the create action', async () => {
  await mount()
  const opened = await agent.act({
    steps: [{ ref: control('New topic')!.ref, action: 'setOpen', args: [true] }],
  })
  expect(opened).toMatchObject({ ok: true })
  flush()
  await settle()
  const result = await agent.act({
    steps: [
      { ref: control('Topic name')!.ref, action: 'setValue', args: ['Release notes'] },
      { ref: control('Kind')!.ref, action: 'setValue', args: ['+ new'] },
    ],
  })
  expect(result).toMatchObject({ ok: true })
  flush()
  await settle()
  const created = await agent.act({
    steps: [
      { ref: control('New kind')!.ref, action: 'setValue', args: ['research'] },
      { ref: control('Create topic')!.ref, action: 'press' },
    ],
  })
  expect(created).toMatchObject({ ok: true })
  flush()
  await settle()
  expect(harness.action).toHaveBeenCalledWith(
    '/api/extensions/topics/actions/create',
    { name: 'Release notes', kind: 'research' },
    'agent',
  )
})
