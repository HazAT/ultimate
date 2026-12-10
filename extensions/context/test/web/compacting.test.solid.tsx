import type { ConversationId, TaskGraphNode } from '@earendil-works/pi-durable'
import { settle } from '@ui-sdk/core/testing'
import { flush } from 'solid-js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { parseConversationId, parseTaskId } from '../../../../lib/ids.shared.ts'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { provide } from '../../../../web/src/sdk/types.ts'
import { ConversationScope, ParkedRuns, RunStart } from '@/sdk/solid'
import { ContextDoc } from '../../../conversations/refs.ts'
import { CompactingCard } from '../../change.solid.tsx'

const harness = vi.hoisted(() => ({ sources: [] as FakeSource[] }))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { fakeSubscriptions } = await import('../../../../test/web/fake-source.ts')
  const server = fakeSubscriptions(harness.sources)
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) =>
    server.handle(input as string, init) ?? Response.json({ ok: true })
  return {
    store: createStore({
      eventSource: (url) => {
        const stream = new FakeSource(url)
        harness.sources.push(stream)
        return stream
      },
      fetch,
    }),
    registry: createRegistry(),
    uiState: createUiState(undefined),
    api: {},
    server,
  }
})

import * as client from '../../../../web/src/sdk/client.ts'

const { store, registry, server } = client as typeof client & {
  server: ReturnType<typeof fakeSubscriptions>
}
const shown = parseConversationId(7)
const other = parseConversationId(8)
const compaction = (overrides: Partial<TaskGraphNode> = {}): TaskGraphNode => ({
  id: parseTaskId(30),
  kind: 'pi.compaction',
  conversationId: shown,
  background: false,
  abortRequested: false,
  state: { status: 'running', phase: 'summarize' },
  conversations: [],
  ...overrides,
})
const sendTasks = (...tasks: TaskGraphNode[]) => {
  harness.sources.at(-1)!.send('tasks', {
    tasks: Object.fromEntries(tasks.map((task) => [task.id, task])),
  })
  flush()
}
const mount = async (parked: ReadonlySet<ConversationId> = new Set(), startedAt?: number) => {
  await registry.setLoaders({
    'extensions/pause/web.solid.tsx': async () => ({
      default: { provides: [provide(ParkedRuns, () => () => parked)] },
    }),
    'extensions/system/web.solid.tsx': async () => ({
      default: { provides: [provide(RunStart, () => () => startedAt)] },
    }),
  })
  const view = renderSolid(() => (
    <ConversationScope value={shown}>
      <CompactingCard />
    </ConversationScope>
  ))
  flush()
  await settle()
  return view
}
const card = (view: HTMLElement) => view.querySelector<HTMLElement>('[data-compacting]')

beforeEach(async () => {
  store.start()
  harness.sources.at(-1)!.open()
  sendTasks()
})
afterEach(() => {
  store.stop()
  vi.useRealTimers()
})

it('shows a live compaction with the context size, phase and elapsed time, and leaves when it ends', async () => {
  const view = await mount()
  expect(card(view)).toBeNull()

  sendTasks(compaction())
  await settle()
  server
    .of(shown)!
    .send('doc', { kind: ContextDoc.kind, value: { tokens: 412_000, window: 1_000_000, at: 1 } })
  flush()
  expect(card(view)?.dataset.compacting).toBe('running')
  expect(view.textContent).toContain('Compacting context')
  expect(view.textContent).toContain('summarize')
  expect(view.textContent).toContain('412k')
  expect(view.textContent).toContain('41% of 1.0M')
  expect(view.textContent).not.toContain('ms')

  sendTasks()
  expect(card(view)).toBeNull()

  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  sendTasks(compaction())
  vi.advanceTimersByTime(3000)
  flush()
  expect(view.textContent).toContain('3.0s')
})

it('names each state of the compaction task', async () => {
  const view = await mount()
  const stateOf = (task: TaskGraphNode) => {
    sendTasks(task)
    return card(view)?.dataset.compacting
  }
  expect(stateOf(compaction({ state: { status: 'pending', phase: 'select' } }))).toBe('queued')
  expect(
    stateOf(
      compaction({ state: { status: 'sleeping', phase: 'select', until: Date.now() + 60_000 } }),
    ),
  ).toBe('retrying')
  expect(view.textContent).toMatch(/in \d+s/)
  expect(stateOf(compaction({ abortRequested: true }))).toBe('stopping')
  expect(stateOf(compaction({ blocked: 'missing_task' }))).toBe('blocked')
  expect(view.textContent).toContain('missing task')
  expect(stateOf(compaction({ state: { status: 'completing', outcome: 'completed' } }))).toBe(
    'running',
  )
})

it('pairs trigger and attempt from live compaction state with server start time', async ({
  onTestFinished,
}) => {
  const release = store.watchConversation(shown)
  onTestFinished(release)
  const now = 1_000_000
  const view = await mount(new Set(), now - 70_000)
  server.of(shown)?.send('view', {
    conversation: { id: shown },
    entries: [],
    docs: {
      'pi.live': {
        compactions: [{ taskId: parseTaskId(30), trigger: 'manual', blocking: false, attempt: 2 }],
      },
    },
  })
  vi.useFakeTimers({ now, toFake: ['Date', 'setInterval', 'clearInterval'] })
  sendTasks(compaction({ state: { status: 'running', phase: 'select' } }))
  expect(view.textContent).toContain('manual')
  expect(view.textContent).toContain('select · attempt 2')
  expect(view.textContent).toContain('1m 10s')
})

it('shows a compaction held by Pause as paused until it runs', async () => {
  const view = await mount(new Set([shown]))
  sendTasks(compaction({ state: { status: 'pending', phase: 'select' } }))
  expect(card(view)?.dataset.compacting).toBe('paused')
  expect(view.textContent).toContain('resumes on Play')
  sendTasks(compaction({ state: { status: 'running', phase: 'select' } }))
  expect(card(view)?.dataset.compacting).toBe('running')
})

it('ignores a compaction of another conversation', async () => {
  const view = await mount()
  sendTasks(compaction({ conversationId: other }))
  expect(card(view)).toBeNull()
})
