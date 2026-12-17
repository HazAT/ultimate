import type { TaskId } from '@earendil-works/pi-durable'
import { settle } from '@ui-sdk/core/testing'
import { flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import { ROOT } from '@/sdk/solid'
import { provide } from '@/sdk/types.ts'
import { parseConversationId, parseEntryId } from '../../../../lib/ids.shared.ts'
import { EVENT_FEED } from '../../../../shared/events.ts'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { registry, store, uiState } from '../../../../web/src/sdk/client.ts'
import { Committed } from '../../../coding-tools/refs.ts'
import { ActivityAction, OverviewDoc } from '../../../conversations/refs.ts'
import { MessagesDoc, StartedDoc } from '../../../messages/refs.ts'
import { StandingDoc } from '../../../subagents/refs.ts'
import { ProgressAction, SubmissionLanded, WorkspacesDoc } from '../../../workspaces/refs.ts'
import { Unlisted } from '../../points.web.ts'
import { Conversations } from '../../sidebar.solid.tsx'

const harness = vi.hoisted(() => ({ sources: [] as FakeSource[], posts: [] as string[] }))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const handled = server.handle(input as string, init)
    if (handled) return handled
    harness.posts.push(`${input as string} ${init?.body as string}`)
    return Response.json({ result: null })
  }
  const clientStore = createStore({
    eventSource: (url) => {
      const stream = new FakeSource(url)
      harness.sources.push(stream)
      return stream
    },
    fetch,
  })
  const api = createApi(clientStore, { fetch })
  return {
    store: clientStore,
    api,
    reads: createReads(api, clientStore),
    registry: createRegistry(),
    uiState: createUiState(undefined),
  }
})

const server = fakeSubscriptions(harness.sources, () => Response.json({ result: null }))

function resetUi() {
  for (const key of Object.keys(uiState.snapshot())) uiState.delete(key)
}

function mount(onTestFinished: (cleanup: () => void) => void) {
  resetUi()
  store.start()
  onTestFinished(() => {
    store.stop()
    resetUi()
  })
  const stream = harness.sources.at(-1)!
  stream.open()
  const container = renderSolid(() => <Conversations />)
  return { stream, container }
}

it('keeps one @ultimate row while the standing document loads', async ({ onTestFinished }) => {
  const { stream, container } = mount(onTestFinished)
  const ultimate = parseConversationId(2)
  const voice = parseConversationId(3)
  const lander = parseConversationId(4)
  stream.send('conversations', [
    { id: ROOT, busy: false },
    { id: ultimate, title: '@ultimate', label: 'agent', busy: false },
    { id: voice, title: '@voice', label: 'agent', busy: false },
    { id: lander, title: 'Lander', label: 'lander', busy: false },
  ])
  await settle()
  flush()
  const standing = () => [...container.querySelectorAll<HTMLElement>('[data-standing]')]
  expect(standing().map((row) => row.dataset.standing)).toEqual(['ultimate', 'lander'])

  server.of(ROOT)!.send('doc', { kind: StandingDoc.kind, value: { ultimate, voice } })
  flush()
  expect(standing().map((row) => [row.dataset.standing, row.dataset.conversation])).toEqual([
    ['ultimate', '2'],
    ['lander', '4'],
    ['voice', '3'],
  ])
})

it('keeps the same work and activity subscriptions when in-flight branches reorder', async ({
  onTestFinished,
}) => {
  const { stream, container } = mount(onTestFinished)
  const first = parseConversationId(3)
  const second = parseConversationId(12)
  const child = parseConversationId(10)
  const ultimate = parseConversationId(2)
  const branchOf = { conversationId: ultimate, at: parseEntryId(1) }
  const publish = (inputAt: number) =>
    stream.send('conversations', [
      { id: ROOT, busy: false },
      { id: ultimate, title: '@ultimate', label: 'agent', busy: false },
      { id: first, branchOf, busy: false, inputAt },
      { id: second, branchOf, busy: false, inputAt: 2 },
      { id: child, parentConversationId: first, ownerTaskId: 4 as TaskId, busy: false },
    ])
  publish(1)
  await settle()
  const root = server.of(ROOT)!
  root.send('doc', { kind: StandingDoc.kind, value: { ultimate } })
  root.send('doc', {
    kind: WorkspacesDoc.kind,
    value: {
      items: { [first]: { state: 'ready' }, [second]: { state: 'ready' } },
      queue: [],
      results: {},
    },
  })
  flush()
  await settle()
  const order = () =>
    [...container.querySelectorAll<HTMLElement>('[data-in-flight]')].map(
      (row) => row.dataset.inFlight,
    )
  const opened = (ref: { extension: string; name: string }) =>
    server.reads.filter(
      ({ stream: id, read }) =>
        id === stream.id && read.extension === ref.extension && read.action === ref.name,
    )
  const work = opened(ProgressAction)
  const activity = opened(ActivityAction)
  expect(order()).toEqual(['12', '3'])
  expect(work.map(({ read }) => read.args)).toEqual([{ ids: [second] }, { ids: [first] }])
  expect(activity.map(({ read }) => read.args)).toEqual([{ ids: [first, child, second] }])

  publish(3)
  flush()
  await settle()
  expect(order()).toEqual(['3', '12'])
  expect(opened(ProgressAction)).toEqual(work)
  expect(opened(ActivityAction)).toEqual(activity)
  expect([...work, ...activity].every((read) => !read.closed)).toBe(true)
})

it('refetches only the work of the branch that committed or ended its turn', async ({
  onTestFinished,
}) => {
  const { stream } = mount(onTestFinished)
  const ultimate = parseConversationId(2)
  const first = parseConversationId(3)
  const second = parseConversationId(4)
  const branchOf = { conversationId: ultimate, at: parseEntryId(1) }
  stream.send('conversations', [
    { id: ROOT, busy: false },
    { id: ultimate, title: '@ultimate', label: 'agent', busy: false },
    { id: first, branchOf, busy: false, inputAt: 1 },
    { id: second, branchOf, busy: false, inputAt: 2 },
  ])
  await settle()
  const root = server.of(ROOT)!
  root.send('doc', { kind: StandingDoc.kind, value: { ultimate } })
  root.send('doc', {
    kind: WorkspacesDoc.kind,
    value: {
      items: {
        [first]: { state: 'ready', branch: 'ultimate/first', target: 'main' },
        [second]: { state: 'ready', branch: 'ultimate/second', target: 'main' },
      },
      queue: [],
      results: {},
    },
  })
  flush()
  await settle()
  harness.posts.length = 0
  root.send('doc', {
    kind: EVENT_FEED,
    value: {
      events: [
        {
          id: 1,
          name: Committed.name,
          kind: Committed.kind,
          v: 1,
          at: '2026-01-01T00:00:00.000Z',
          data: { conversation: first, branch: 'ultimate/first' },
        },
      ],
    },
  })
  flush()
  await settle()
  expect(harness.posts.filter((post) => post.includes('/actions/progress'))).toEqual([
    `/api/extensions/workspaces/actions/progress ${JSON.stringify({ args: { ids: [first] }, conversationId: ROOT })}`,
  ])

  const turn = (busy: boolean) =>
    stream.send('conversations', [
      { id: ROOT, busy: false },
      { id: ultimate, title: '@ultimate', label: 'agent', busy: false },
      { id: first, branchOf, busy: false, inputAt: 1 },
      { id: second, branchOf, busy, inputAt: 2 },
    ])
  turn(true)
  flush()
  await settle()
  harness.posts.length = 0
  turn(false)
  flush()
  await settle()
  expect(harness.posts.filter((post) => post.includes('/actions/progress'))).toEqual([
    `/api/extensions/workspaces/actions/progress ${JSON.stringify({ args: { ids: [second] }, conversationId: ROOT })}`,
  ])

  const event = (
    id: number,
    kind: { name: string; kind: string },
    data: Record<string, string | number>,
  ) => ({
    id,
    name: kind.name,
    kind: kind.kind,
    v: 1,
    at: '2026-01-01T00:00:00.000Z',
    data,
  })
  const others = Array.from({ length: 25 }, (_, n) =>
    event(3 + n, Committed, { conversation: ultimate, branch: 'elsewhere' }),
  )
  const feed = [event(2, Committed, { conversation: second, branch: 'ultimate/second' }), ...others]
  harness.posts.length = 0
  root.send('doc', { kind: EVENT_FEED, value: { events: feed } })
  flush()
  await settle()
  expect(harness.posts.filter((post) => post.includes('/actions/progress'))).toEqual([
    `/api/extensions/workspaces/actions/progress ${JSON.stringify({ args: { ids: [second] }, conversationId: ROOT })}`,
  ])

  harness.posts.length = 0
  root.send('doc', {
    kind: EVENT_FEED,
    value: { events: [...feed, event(30, SubmissionLanded, { lander: ultimate, target: 'main' })] },
  })
  flush()
  await settle()
  expect(harness.posts.filter((post) => post.includes('/actions/progress')).toSorted()).toEqual(
    [first, second].map(
      (id) =>
        `/api/extensions/workspaces/actions/progress ${JSON.stringify({ args: { ids: [id] }, conversationId: ROOT })}`,
    ),
  )
})

it('nests branches a standing agent started under its row, folded, with an attention count', async ({
  onTestFinished,
}) => {
  const { stream, container } = mount(onTestFinished)
  const ultimate = parseConversationId(2)
  const triage = parseConversationId(3)
  const own = parseConversationId(10)
  const asking = parseConversationId(11)
  const quiet = parseConversationId(12)
  const branchOf = { conversationId: ultimate, at: parseEntryId(1) }
  stream.send('conversations', [
    { id: ROOT, busy: false },
    { id: ultimate, title: '@ultimate', label: 'agent', busy: false },
    { id: triage, title: '@triage', label: 'agent', busy: false },
    { id: own, branchOf, busy: false, inputAt: 3 },
    { id: asking, branchOf, busy: false, inputAt: 2 },
    { id: quiet, branchOf, busy: false, inputAt: 1 },
  ])
  await settle()
  const root = server.of(ROOT)!
  root.send('doc', { kind: StandingDoc.kind, value: { ultimate, triage } })
  root.send('doc', { kind: WorkspacesDoc.kind, value: { items: {}, queue: [], results: {} } })
  root.send('doc', {
    kind: MessagesDoc.kind,
    value: {
      messages: [
        { id: 1, from: asking, to: 'user', text: 'Merge?', at: 1, reply: true, state: 'delivered' },
      ],
      next: 2,
    },
  })
  flush()
  await settle()
  for (const [id, by] of [
    [own, ultimate],
    [asking, triage],
    [quiet, triage],
  ])
    server.of(id)!.send('doc', { kind: StartedDoc.kind, value: { by } })
  flush()
  const rows = (selector: string) =>
    [...container.querySelectorAll<HTMLElement>(`${selector} [data-in-flight]`)].map(
      (row) => row.dataset.inFlight,
    )
  const group = () => container.querySelector('[data-standing-flights="triage"]')!
  expect(rows('[data-sidebar-section="in-flight"]')).toEqual(['10'])
  expect(group().previousElementSibling?.querySelector('[data-standing="triage"]')).not.toBeNull()
  expect(group().querySelector('[aria-label="Branches of @triage"]')?.textContent).toContain('2')
  expect(group().querySelector('[data-attention]')?.textContent).toBe('1')
  expect(rows('[data-standing-flights="triage"]')).toEqual([])
  root.send('doc', {
    kind: OverviewDoc.kind,
    value: { conversations: { [quiet]: { runState: 'error' } } },
  })
  flush()
  expect(group().querySelector('[data-attention]')?.textContent).toBe('2')

  group().querySelector<HTMLElement>('[aria-label="Branches of @triage"]')!.click()
  flush()
  await settle()
  expect(rows('[data-standing-flights="triage"]')).toEqual(['11', '12'])
})

it('keeps the branches of a standing agent an extension unlisted in flight', async ({
  onTestFinished,
}) => {
  const ultimate = parseConversationId(2)
  const triage = parseConversationId(3)
  const branch = parseConversationId(10)
  await registry.setLoaders({
    'extensions/sample/web.solid.tsx': async () => ({
      default: { provides: [provide(Unlisted, () => () => new Set([triage]))] },
    }),
  })
  onTestFinished(() => void registry.setLoaders({}))
  const { stream, container } = mount(onTestFinished)
  stream.send('conversations', [
    { id: ROOT, busy: false },
    { id: ultimate, title: '@ultimate', label: 'agent', busy: false },
    { id: triage, title: '@triage', label: 'agent', busy: false },
    { id: branch, branchOf: { conversationId: ultimate, at: parseEntryId(1) }, busy: false },
  ])
  await settle()
  const root = server.of(ROOT)!
  root.send('doc', { kind: StandingDoc.kind, value: { ultimate, triage } })
  root.send('doc', { kind: WorkspacesDoc.kind, value: { items: {}, queue: [], results: {} } })
  flush()
  await settle()
  server.of(branch)!.send('doc', { kind: StartedDoc.kind, value: { by: triage } })
  flush()
  expect(container.querySelector('[data-standing="triage"]')).toBeNull()
  expect(
    [
      ...container.querySelectorAll<HTMLElement>(
        '[data-sidebar-section="in-flight"] [data-in-flight]',
      ),
    ].map((row) => row.dataset.inFlight),
  ).toEqual(['10'])
})

it('shows a branch started from an unlisted thread of @ultimate in flight and keeps it there after the thread closes', async ({
  onTestFinished,
}) => {
  const ultimate = parseConversationId(2)
  const thread = parseConversationId(4)
  const branch = parseConversationId(10)
  await registry.setLoaders({
    'extensions/sample/web.solid.tsx': async () => ({
      default: { provides: [provide(Unlisted, () => () => new Set([thread]))] },
    }),
  })
  onTestFinished(() => void registry.setLoaders({}))
  const { stream, container } = mount(onTestFinished)
  stream.send('conversations', [
    { id: ROOT, busy: false },
    { id: ultimate, title: '@ultimate', label: 'agent', busy: false },
    {
      id: thread,
      title: 'A thread',
      label: 'thread',
      branchOf: { conversationId: ultimate, at: parseEntryId(1) },
      busy: false,
      inputAt: 1,
    },
    {
      id: branch,
      title: 'Thread branch',
      label: 'coordinator',
      branchOf: { conversationId: thread, at: parseEntryId(2) },
      busy: false,
      inputAt: 2,
    },
  ])
  await settle()
  const root = server.of(ROOT)!
  root.send('doc', { kind: StandingDoc.kind, value: { ultimate } })
  root.send('doc', { kind: WorkspacesDoc.kind, value: { items: {}, queue: [], results: {} } })
  flush()
  await settle()
  server.of(branch)?.send('doc', { kind: StartedDoc.kind, value: { by: thread } })
  flush()
  const inFlightIds = () =>
    [
      ...container.querySelectorAll<HTMLElement>(
        '[data-sidebar-section="in-flight"] [data-in-flight]',
      ),
    ].map((row) => row.dataset.inFlight)
  expect(inFlightIds()).toEqual(['10'])
  expect(container.querySelector('[aria-label="Earlier conversations"]')).toBeNull()
  expect(container.querySelector(`[data-conversation="${thread}"]`)).toBeNull()
  expect(container.querySelector(`[data-in-flight="${thread}"]`)).toBeNull()

  uiState.set('ext.conversations.concluded', [thread])
  flush()
  expect(inFlightIds()).toEqual(['10'])
  expect(container.querySelector('[aria-label="Earlier conversations"]')).toBeNull()
  expect(container.querySelector('[aria-label="Concluded conversations"]')).toBeNull()
})

it('walks past unlisted threads for another standing agent and for sub-branches in earlier and concluded', async ({
  onTestFinished,
}) => {
  const ultimate = parseConversationId(2)
  const triage = parseConversationId(3)
  const triageThread = parseConversationId(4)
  const parentThread = parseConversationId(5)
  const triageBranch = parseConversationId(10)
  const landedParent = parseConversationId(11)
  const landedChild = parseConversationId(12)
  await registry.setLoaders({
    'extensions/sample/web.solid.tsx': async () => ({
      default: {
        provides: [provide(Unlisted, () => () => new Set([triageThread, parentThread]))],
      },
    }),
  })
  onTestFinished(() => void registry.setLoaders({}))
  const { stream, container } = mount(onTestFinished)
  stream.send('conversations', [
    { id: ROOT, busy: false },
    { id: ultimate, title: '@ultimate', label: 'agent', busy: false },
    { id: triage, title: '@triage', label: 'agent', busy: false },
    {
      id: triageThread,
      title: 'Triage thread',
      label: 'thread',
      branchOf: { conversationId: triage, at: parseEntryId(1) },
      busy: false,
      inputAt: 1,
    },
    {
      id: triageBranch,
      title: 'Triage branch',
      label: 'coordinator',
      branchOf: { conversationId: triageThread, at: parseEntryId(2) },
      busy: false,
      inputAt: 4,
    },
    {
      id: landedParent,
      title: 'Landed parent',
      label: 'coordinator',
      branchOf: { conversationId: ultimate, at: parseEntryId(1) },
      busy: false,
      inputAt: 1,
    },
    {
      id: parentThread,
      title: 'Parent thread',
      label: 'thread',
      branchOf: { conversationId: landedParent, at: parseEntryId(2) },
      busy: false,
      inputAt: 2,
    },
    {
      id: landedChild,
      title: 'Landed child',
      label: 'coordinator',
      branchOf: { conversationId: parentThread, at: parseEntryId(3) },
      busy: false,
      inputAt: 3,
    },
  ])
  await settle()
  const root = server.of(ROOT)!
  root.send('doc', { kind: StandingDoc.kind, value: { ultimate, triage } })
  root.send('doc', {
    kind: WorkspacesDoc.kind,
    value: {
      items: {},
      queue: [],
      results: {
        a: { conversationId: landedParent, outcome: 'landed', at: 5, steps: [] },
        b: { conversationId: landedChild, outcome: 'landed', at: 5, steps: [] },
      },
    },
  })
  flush()
  await settle()
  server.of(triageBranch)?.send('doc', { kind: StartedDoc.kind, value: { by: triageThread } })
  flush()

  const rows = (selector: string) =>
    [...container.querySelectorAll<HTMLElement>(`${selector} [data-in-flight]`)].map(
      (row) => row.dataset.inFlight,
    )
  const group = () => container.querySelector('[data-standing-flights="triage"]')
  expect(rows('[data-sidebar-section="in-flight"]')).toEqual([])
  expect(group()?.querySelector('[aria-label="Branches of @triage"]')?.textContent).toContain('1')
  group()?.querySelector<HTMLElement>('[aria-label="Branches of @triage"]')?.click()
  flush()
  await settle()
  expect(rows('[data-standing-flights="triage"]')).toEqual(['10'])

  const earlierButton = container.querySelector<HTMLElement>('[aria-label="Earlier conversations"]')
  expect(earlierButton?.textContent).toContain('Earlier · 1')
  earlierButton?.click()
  flush()
  const earlierSection = container.querySelector('section[aria-label="Earlier conversations"]')
  expect(
    earlierSection?.querySelector(
      `[data-branches-of="${landedParent}"] [data-conversation="${landedChild}"]`,
    ),
  ).not.toBeNull()
  expect(earlierSection?.querySelector(`[data-conversation="${triageBranch}"]`)).toBeNull()

  uiState.set('ext.conversations.concluded', [triageThread, landedParent])
  flush()
  expect(rows('[data-standing-flights="triage"]')).toEqual(['10'])
  expect(container.querySelector('[aria-label="Earlier conversations"]')).toBeNull()
  const concludedButton = container.querySelector<HTMLElement>(
    '[aria-label="Concluded conversations"]',
  )
  expect(concludedButton?.textContent).toContain('Concluded · 2')
  concludedButton?.click()
  flush()
  const concludedSection = container.querySelector('section[aria-label="Concluded conversations"]')
  expect(
    concludedSection?.querySelector(
      `[data-branches-of="${landedParent}"] [data-conversation="${landedChild}"]`,
    ),
  ).not.toBeNull()
})
