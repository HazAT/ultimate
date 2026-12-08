import type { TaskId } from '@earendil-works/pi-durable'
import { settle } from '@ui-sdk/core/testing'
import { createAgent } from '@ui-sdk/solid/agent'
import { flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import { ROOT } from '@/sdk/solid'
import { provide } from '@/sdk/types.ts'
import { parseConversationId, parseEntryId } from '../../../../lib/ids.shared.ts'
import { SOURCE_HEADER, UI_REVISION } from '../../../../shared/protocol.ts'
import type { ExtensionActionRequest, UiUpdateRequest } from '../../../../shared/protocol.ts'
import { expectDistinctAgentNames } from '../../../../test/web/agent-names.ts'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { registry, store, uiState } from '../../../../web/src/sdk/client.ts'
import { BackgroundGroupsDoc } from '../../../coding-tools/refs.ts'
import { OverviewDoc } from '../../../conversations/refs.ts'
import { ConversationPhase } from '../../../conversations/ui.solid.tsx'
import { RootsDoc } from '../../../lineage/refs.ts'
import { MessagesDoc } from '../../../messages/refs.ts'
import { RunsDoc, StandingDoc } from '../../../subagents/refs.ts'
import { Conversations, Seen } from '../../sidebar.solid.tsx'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  server: undefined as ReturnType<typeof fakeSubscriptions> | undefined,
  writes: [] as { key: string; value: unknown; source: string | null }[],
  renames: [] as { body: ExtensionActionRequest; source: string | null }[],
  activity: {} as Record<string, unknown>,
  echo: undefined as ((ops: UiUpdateRequest['ops']) => number) | undefined,
}))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = input as string
    const source = new Headers(init?.headers).get(SOURCE_HEADER)
    if (path === '/api/ui') {
      const { ops } = JSON.parse(init!.body as string) as UiUpdateRequest
      for (const { key, value } of ops) harness.writes.push({ key, value, source })
      return Response.json({ ok: true, rev: harness.echo?.(ops) ?? 1 })
    }
    if (path.endsWith('/conversations/actions/rename')) {
      harness.renames.push({
        body: JSON.parse(init!.body as string) as ExtensionActionRequest,
        source,
      })
      return Response.json({ result: {} })
    }
    if (path.endsWith('/workspaces/actions/repo')) return Response.json({ result: null })
    if (path.endsWith('/conversations/actions/activity'))
      return Response.json({ result: harness.activity })
    return harness.server?.handle(path, init) ?? Response.json({ result: [] })
  }
  const { answerReadsWith } = await import('../../../../test/web/fake-source.ts')
  const pageFetch = answerReadsWith(fetch)
  const clientStore = createStore({
    eventSource: (url) => {
      const stream = new FakeSource(url)
      harness.sources.push(stream)
      return stream
    },
    fetch: pageFetch,
  })
  const api = createApi(clientStore, { fetch: pageFetch })
  return {
    store: clientStore,
    api,
    reads: createReads(api, clientStore),
    registry: createRegistry(),
    uiState: createUiState(api.updateUi),
  }
})

const agent = createAgent()
harness.server = fakeSubscriptions(harness.sources)
const branch = parseConversationId(12)
const ultimate = parseConversationId(2)
const child = parseConversationId(13)
const earlier = parseConversationId(17)
const conversations = [
  { id: ROOT, title: 'History', busy: false },
  { id: ultimate, title: '@ultimate', label: 'agent', busy: false },
  {
    id: branch,
    title: 'A branch',
    branchOf: { conversationId: ROOT, at: parseEntryId(1) },
    busy: false,
    inputAt: 2,
  },
  { id: earlier, title: 'Earlier chat', busy: false, inputAt: 1 },
]

async function mount(onTestFinished: (cleanup: () => void) => void) {
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }))
  store.start()
  onTestFinished(() => {
    store.stop()
    vi.unstubAllGlobals()
  })
  const stream = harness.sources.at(-1)!
  stream.open()
  stream.send('conversations', conversations)
  const container = renderSolid(() => <Conversations />)
  await settle()
  const root = () => harness.server!.of(ROOT)!
  root().send('doc', { kind: RootsDoc.kind, value: { roots: [ROOT] } })
  root().send('doc', { kind: StandingDoc.kind, value: { ultimate } })
  root().send('doc', { kind: OverviewDoc.kind, value: { conversations: {} } })
  root().send('doc', { kind: MessagesDoc.kind, value: { messages: [], next: 1 } })
  root().send('doc', { kind: RunsDoc.kind, value: {} })
  flush()
  return { container, root, stream }
}

it('shows working, a phase word or reviewing for a busy direct reviewer by definition, not label', async ({
  onTestFinished,
}) => {
  await registry.setLoaders({})
  const { container, root, stream } = await mount(onTestFinished)
  root().send('doc', {
    kind: OverviewDoc.kind,
    value: { conversations: { [branch]: { runState: 'working' } } },
  })
  flush()
  const row = container.querySelector(`[data-in-flight="${branch}"]`)!
  expect(row.querySelector('[title="working"]')).not.toBeNull()
  await registry.setLoaders({
    'extensions/sample/web.solid.tsx': async () => ({
      default: {
        provides: [
          provide(
            ConversationPhase,
            (id) => () => (id() === branch ? { word: 'implementing', waiting: false } : undefined),
          ),
        ],
      },
    }),
  })
  await settle()
  flush()
  expect(row.querySelector('[title="implementing"]')).not.toBeNull()
  stream.send('conversations', [
    ...conversations,
    {
      id: child,
      parentConversationId: branch,
      ownerTaskId: 3 as TaskId,
      busy: false,
      label: 'Check changes',
    },
  ])
  root().send('doc', {
    kind: OverviewDoc.kind,
    value: {
      conversations: { [branch]: { runState: 'working' }, [child]: { runState: 'working' } },
    },
  })
  for (const reviewer of ['reviewer', 'reviewer-simplicity']) {
    root().send('doc', { kind: RunsDoc.kind, value: { [child]: { agent: reviewer } } })
    flush()
    expect(row.querySelector('[title="reviewing"]')).not.toBeNull()
  }
  root().send('doc', { kind: RunsDoc.kind, value: {} })
  flush()
  expect(row.querySelector('[title="implementing"]')).not.toBeNull()
  expect(container.querySelector(`[data-in-flight="${branch}"]`)).toBe(row)
})

it("shows the coordinator's own turns and calls, the tree's cost, its workers and its own silence", async ({
  onTestFinished,
}) => {
  vi.useFakeTimers({ now: 30 * 60_000, toFake: ['Date'] })
  onTestFinished(() => {
    vi.useRealTimers()
  })
  harness.activity = {
    [branch]: { turns: 3, calls: 41, cost: 1.5, lastAt: 10 * 60_000 },
    [child]: { turns: 1, calls: 9, cost: 0.75, lastAt: 29 * 60_000 },
  }
  await registry.setLoaders({})
  const { container, root, stream } = await mount(onTestFinished)
  stream.send('conversations', [
    ...conversations,
    { id: child, parentConversationId: branch, ownerTaskId: 3 as TaskId, busy: true },
  ])
  root().send('doc', {
    kind: OverviewDoc.kind,
    value: {
      conversations: { [branch]: { runState: 'working' }, [child]: { runState: 'working' } },
    },
  })
  const line = () =>
    container
      .querySelector(`[data-in-flight="${branch}"]`)
      ?.closest('li')
      ?.querySelector(`[data-flight-activity="${branch}"]`)
  await vi.waitFor(() => {
    flush()
    expect(line()?.textContent).toContain('3 turns · 41 calls · $2.25 · with 1 worker')
  })
  expect(line()?.textContent).toContain('with 1 worker·quiet 20m')
  expect(line()?.querySelector('[data-silent]')).not.toBeNull()
  root().send('doc', {
    kind: OverviewDoc.kind,
    value: { conversations: { [child]: { runState: 'working' } } },
  })
  flush()
  expect(line()?.textContent).toContain('with 1 worker')
  expect(line()?.querySelector('[data-silent]')).toBeNull()
  stream.send('conversations', conversations)
  root().send('doc', { kind: OverviewDoc.kind, value: { conversations: {} } })
  await vi.waitFor(() => {
    flush()
    expect(line()?.textContent).toContain('· alone')
  })
  expect(line()?.querySelector('[data-silent]')).toBeNull()
  harness.activity = {}
})

it('keeps a coordinator and its owned subagent working until the background group ends', async ({
  onTestFinished,
}) => {
  await registry.setLoaders({})
  const { container, root, stream } = await mount(onTestFinished)
  const coordinator = parseConversationId(10)
  const worker = parseConversationId(11)
  stream.send('conversations', [
    ...conversations,
    {
      id: coordinator,
      title: 'Coordinator',
      branchOf: { conversationId: earlier, at: parseEntryId(1) },
      busy: false,
    },
    { id: worker, parentConversationId: coordinator, ownerTaskId: 3 as TaskId, busy: false },
  ])
  const background = (started: Record<string, string[]>) => {
    root().send('doc', { kind: BackgroundGroupsDoc.kind, value: { started } })
    flush()
  }
  background({ [worker]: ['g'] })
  for (const label of ['Earlier conversations', `Sub-agents of conversation ${coordinator}`]) {
    const ref = agent.snapshot().find((entry) => !entry.offPage && entry.label === label)!.ref
    expect(await agent.act({ steps: [{ ref, action: 'setOpen', args: [true] }] })).toMatchObject({
      ok: true,
    })
    flush()
  }
  const row = container.querySelector(`[data-conversation="${coordinator}"]`)!
  const childRow = container.querySelector(`[data-child-conversation="${worker}"]`)!
  expect(row.querySelector('[data-status="working"]')).not.toBeNull()
  expect(row.querySelector('[aria-label="Background running · row #10"]')).not.toBeNull()
  expect(childRow.textContent).toContain('Working')
  background({})
  expect(row.querySelector('[data-status="working"]')).toBeNull()
  expect(childRow.textContent).toContain('Idle')
})

it('marks a never-opened branch unseen once it answers after seen tracking began', async ({
  onTestFinished,
}) => {
  vi.useFakeTimers({ now: 4_000, toFake: ['Date'] })
  onTestFinished(() => {
    vi.useRealTimers()
  })
  await registry.setLoaders({})
  const { container, stream } = await mount(onTestFinished)
  renderSolid(() => <Seen />)
  flush()
  const since = (write: { key: string }) => write.key === 'ext.conversations.seenSince'
  expect(harness.writes.some(since)).toBe(false)
  stream.send('ui', { value: {} })
  flush()
  await uiState.flush()
  expect(harness.writes.filter(since)).toEqual([
    { key: 'ext.conversations.seenSince', value: 4_000, source: 'app' },
  ])
  const answered = (branchAt: number, chatAt: number) =>
    stream.send(
      'conversations',
      conversations.map((c) =>
        c.id === branch
          ? { ...c, answerAt: branchAt }
          : c.id === earlier
            ? { ...c, answerAt: chatAt }
            : c,
      ),
    )
  const status = () =>
    container
      .querySelector(`[data-in-flight="${branch}"] [data-status]`)
      ?.getAttribute('data-status')
  answered(3_000, 5_000)
  flush()
  expect(status()).toBe('idle')
  answered(5_000, 5_000)
  flush()
  expect(status()).toBe('unseen')
  const ref = agent.snapshot().find((entry) => entry.label === 'Earlier conversations')!.ref
  await agent.act({ steps: [{ ref, action: 'setOpen', args: [true] }] })
  flush()
  expect(container.querySelector(`[data-conversation="${earlier}"]`)).not.toBeNull()
  expect(container.querySelector(`[data-conversation="${earlier}"] [data-status]`)).toBeNull()
  uiState.receive({
    [UI_REVISION]: 1,
    'ext.conversations.seenSince': 4_000,
    'ext.conversations.seen': { [branch]: 5_000 },
  })
  flush()
  expect(status()).toBe('idle')
  answered(6_000, 5_000)
  flush()
  expect(status()).toBe('unseen')
})

it('lets an agent mark a read row unread until it is opened again', async ({ onTestFinished }) => {
  await registry.setLoaders({})
  const { container, root, stream } = await mount(onTestFinished)
  renderSolid(() => <Seen />)
  let ui: Parameters<typeof uiState.receive>[0] = {
    [UI_REVISION]: 2,
    'ext.conversations.seen': { [branch]: 5_000, [earlier]: 5_000 },
  }
  harness.echo = (ops) => {
    const rev = (ui[UI_REVISION] as number) + 1
    const written = ops.flatMap(({ key, value }) => (value === undefined ? [] : [[key, value]]))
    ui = { ...ui, ...Object.fromEntries(written), [UI_REVISION]: rev }
    uiState.receive(ui)
    return rev
  }
  const surface = store.getState().ui.surface
  onTestFinished(() => {
    harness.echo = undefined
    store.setUi({ surface })
    store.show(undefined)
  })
  uiState.receive(ui)
  stream.send(
    'conversations',
    conversations.map((c) => (c.id === branch || c.id === earlier ? { ...c, answerAt: 5_000 } : c)),
  )
  flush()
  const items = (label: string) => agent.snapshot().find((entry) => entry.label === label)?.buttons
  const act = async (label: string, action: string, args?: unknown[]) => {
    const ref = agent.snapshot().find((entry) => entry.label === label)?.ref ?? label
    expect(await agent.act({ steps: [{ ref, action, args }] })).toMatchObject({ ok: true })
    flush()
  }
  const status = () =>
    container
      .querySelector(`[data-in-flight="${branch}"] [data-status]`)
      ?.getAttribute('data-status')
  expect(status()).toBe('idle')
  await act('Conversation actions for #12', 'setOpen', [true])
  await expectDistinctAgentNames(agent)
  expect(items('Conversation actions for #12')).toContain('Mark unread')
  await act('Conversation actions for #12', 'press', ['Mark unread'])
  await uiState.flush()
  expect(harness.writes).toContainEqual({
    key: 'ext.conversations.seen',
    value: { [branch]: 4_999, [earlier]: 5_000 },
    source: 'agent',
  })
  expect(status()).toBe('unseen')
  await act('Conversation actions for #12', 'setOpen', [true])
  expect(items('Conversation actions for #12')).not.toContain('Mark unread')
  await act('Conversation actions for #12', 'setOpen', [false])
  await act('Earlier conversations', 'setOpen', [true])
  const overview = (runState?: string) =>
    root().send('doc', {
      kind: OverviewDoc.kind,
      value: { conversations: runState ? { [earlier]: { runState } } : {} },
    })
  overview('error')
  flush()
  await act('Conversation actions for #17', 'setOpen', [true])
  expect(items('Conversation actions for #17')).not.toContain('Mark unread')
  await act('Conversation actions for #17', 'setOpen', [false])
  overview()
  flush()
  const earlierMark = () =>
    container.querySelector(`[data-conversation="${earlier}"] [data-status]`)
  expect(earlierMark()).toBeNull()
  await act('Conversation actions for #17', 'press', ['Mark unread'])
  expect(earlierMark()).not.toBeNull()
  store.show(branch)
  flush()
  await uiState.flush()
  expect(harness.writes).toContainEqual({
    key: 'ext.conversations.seen',
    value: { [branch]: 5_000, [earlier]: 4_999 },
    source: 'app',
  })
  expect(status()).toBe('idle')
  await act('Conversation actions for #12', 'setOpen', [true])
  expect(items('Conversation actions for #12')).not.toContain('Mark unread')
  await act('Conversation actions for #12', 'setOpen', [false])
  store.setUi({ surface: { id: 'inbox', title: 'Inbox' } })
  flush()
  await act('Conversation actions for #12', 'setOpen', [true])
  expect(items('Conversation actions for #12')).not.toContain('Mark unread')
})

it('lets an agent switch, rename, and persist a folded section', async ({ onTestFinished }) => {
  await registry.setLoaders({})
  const { container } = await mount(onTestFinished)
  const ref = (label: string) =>
    agent.snapshot().find((entry) => !entry.offPage && entry.label === label)?.ref ?? label
  const act = async (label: string, action: string, args?: unknown[]) => {
    const result = await agent.act({ steps: [{ ref: ref(label), action, args }] })
    expect(result).toMatchObject({ ok: true })
    flush()
  }
  await act('Earlier conversations', 'setOpen', [true])
  await expectDistinctAgentNames(agent)
  await act('A branch · #12', 'press')
  await uiState.flush()
  expect(harness.writes).toContainEqual({
    key: 'shell.conversation',
    value: branch,
    source: 'agent',
  })
  const row = container.querySelector<HTMLButtonElement>(`[data-in-flight="${branch}"]`)
  row?.focus()
  expect(document.activeElement).toBe(row)
  await act('Conversation actions for #12', 'setOpen', [true])
  await expectDistinctAgentNames(agent)
  await act('Conversation actions for #12', 'press', ['Rename'])
  await act('Edit title of #12', 'setValue', ['  Renamed branch  '])
  await act('Save title of #12', 'press')
  expect(harness.renames).toEqual([
    {
      body: { args: { id: branch, title: 'Renamed branch' }, conversationId: expect.any(Number) },
      source: 'agent',
    },
  ])
  await act('In flight', 'setOpen', [false])
  expect(container.querySelector(`[data-in-flight="${branch}"]`)).toBeNull()
  await uiState.flush()
  expect(harness.writes).toContainEqual({
    key: 'ext.conversations.closedSections',
    value: ['in-flight'],
    source: 'agent',
  })
})

it('shows active ACP sessions working in flight and nests delegated runs under their caller', async ({
  onTestFinished,
}) => {
  await registry.setLoaders({})
  const { container, stream } = await mount(onTestFinished)
  const composer = parseConversationId(20)
  const delegated = parseConversationId(21)
  const send = (composerBusy: boolean, delegatedBusy: boolean) => {
    stream.send('conversations', [
      ...conversations,
      {
        id: composer,
        title: 'Antigravity',
        label: 'acp',
        external: 'antigravity',
        busy: composerBusy,
        inputAt: 4,
      },
      {
        id: delegated,
        title: 'Fix the README',
        label: 'antigravity',
        external: 'antigravity',
        parentConversationId: branch,
        ownerTaskId: 7 as TaskId,
        busy: delegatedBusy,
        inputAt: 5,
      },
    ])
    flush()
  }
  send(true, true)
  const composerRow = container.querySelector(`[data-in-flight="${composer}"]`)!
  expect(composerRow).not.toBeNull()
  expect(composerRow.querySelector('[data-status="working"]')).not.toBeNull()
  expect(composerRow.querySelector('[title="working"]')).not.toBeNull()

  expect(container.querySelector(`[data-in-flight="${delegated}"]`)).toBeNull()
  const branchRow = container.querySelector(`[data-in-flight="${branch}"]`)!
  expect(branchRow.querySelector('[data-status="working"]')).not.toBeNull()
  expect(branchRow.querySelector('[title="Subagents working"]')).not.toBeNull()
  const nestedRow = container.querySelector(`[data-child-conversation="${delegated}"]`)!
  expect(nestedRow).not.toBeNull()
  expect(nestedRow.textContent).toContain('antigravity')
  expect(nestedRow.textContent).toContain('working')

  send(false, false)
  expect(composerRow.querySelector('[data-status="idle"]')).not.toBeNull()
  expect(branchRow.querySelector('[data-status="idle"]')).not.toBeNull()
  expect(nestedRow.textContent).toContain('idle')
})

it('lists a run delegated from a root in flight, since the root row has no sub-agents', async ({
  onTestFinished,
}) => {
  await registry.setLoaders({})
  const { container, stream } = await mount(onTestFinished)
  const delegated = parseConversationId(22)
  stream.send('conversations', [
    ...conversations,
    {
      id: delegated,
      title: 'Summarise the repo',
      label: 'antigravity',
      external: 'antigravity',
      parentConversationId: ROOT,
      ownerTaskId: 8 as TaskId,
      busy: true,
      inputAt: 6,
    },
    {
      id: parseConversationId(23),
      title: 'Dream pass',
      label: 'agent',
      parentConversationId: ROOT,
      ownerTaskId: 9 as TaskId,
      busy: true,
      inputAt: 7,
    },
  ])
  flush()
  expect(container.querySelector(`[data-in-flight="${delegated}"]`)).not.toBeNull()
  expect(container.querySelector('[data-in-flight="23"]')).toBeNull()
})
