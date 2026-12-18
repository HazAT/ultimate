import type { ConversationId } from '@earendil-works/pi-durable'
import { settle } from '@ui-sdk/core/testing'
import { createSignal, flush } from 'solid-js'
import { beforeEach, expect, it, vi } from 'vitest'
import { events, ROOT } from '@/sdk/solid'
import { UI_REVISION } from '../../../../shared/protocol.ts'
import type { UiUpdateRequest } from '../../../../shared/protocol.ts'
import type { FakeSource } from '../../../../test/web/fake-source.ts'
import { fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { provide } from '../../../../web/src/sdk/types.ts'
import { MessagesDoc } from '../../../messages/refs.ts'
import type { Message } from '../../../messages/refs.ts'
import { FILTER, SELECTED, UNLOADED } from '../../items.web.ts'
import type { InboxItem, InboxItemsValue } from '../../points.web.ts'
import { InboxItems } from '../../points.web.ts'
import { InboxDoc } from '../../refs.ts'
import type { Item } from '../../refs.ts'
import { LOAD_SETTLE_MS } from '../../selection.solid.tsx'
import { InboxSurface, WaitingLink } from '../../surface.solid.tsx'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  server: undefined as ReturnType<typeof fakeSubscriptions> | undefined,
  writes: [] as { key: string; value: unknown }[],
  rev: 0,
  desktop: true,
  listeners: new Set<() => void>(),
}))

vi.stubGlobal('matchMedia', (query: string) => ({
  get matches() {
    if (query.includes('min-width')) return harness.desktop
    return false
  },
  addEventListener: (_event: string, listener: () => void) => harness.listeners.add(listener),
  removeEventListener: (_event: string, listener: () => void) => harness.listeners.delete(listener),
}))

vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { FakeSource, answerReadsWith } = await import('../../../../test/web/fake-source.ts')
  const fetch = answerReadsWith(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (input === '/api/ui') {
      const { ops } = JSON.parse(init!.body as string) as UiUpdateRequest
      for (const { key, value } of ops) harness.writes.push({ key, value })
      return Response.json({ ok: true, rev: ++harness.rev })
    }
    return harness.server?.handle(input as string, init) ?? Response.json({ ok: true })
  })
  const store = createStore({
    eventSource: (url) => {
      const stream = new FakeSource(url)
      harness.sources.push(stream)
      return stream
    },
    fetch,
  })
  const api = createApi(store, { fetch })
  return {
    store,
    api,
    registry: createRegistry(),
    uiState: createUiState(api.updateUi, { delayMs: 0 }),
  }
})

import { registry, store, uiState } from '../../../../web/src/sdk/client.ts'

harness.server = fakeSubscriptions(harness.sources)

const setViewport = (desktop: boolean) => {
  harness.desktop = desktop
  for (const listener of harness.listeners) listener()
  flush()
}

const ask = (id: number, at: number, fields: Partial<Message> = {}): Message => ({
  id,
  from: (40 + id) as ConversationId,
  to: 'user',
  text: `**Decision ${id}**\nDetails for decision ${id}`,
  at,
  reply: true,
  state: 'delivered',
  ...fields,
})

const todo = (id: number, at: number, fields: Partial<Item> = {}): Item => ({
  id,
  kind: 'todo',
  owner: 'user',
  text: `Check release step ${id}`,
  at,
  ...fields,
})

const providedItem = (key: string, at: number, title: string): InboxItem => ({
  key,
  at,
  tag: 'check',
  title,
  pane: <div data-provided-pane={key}>Pane for {title}</div>,
})

function receiveUi(values: Record<string, unknown>) {
  uiState.receive({ [UI_REVISION]: ++harness.rev, ...(values as Record<string, never>) })
}

async function sendDocs(messages: Message[], items: Item[] = []) {
  flush()
  await settle()
  harness.server!.of(ROOT)!.send('doc', { kind: MessagesDoc.kind, value: { messages, next: 10 } })
  harness.server!.of(ROOT)!.send('doc', { kind: InboxDoc.kind, value: { items, next: 10 } })
}

beforeEach(() => {
  harness.writes.length = 0
  setViewport(true)
  uiState.restarted()
  receiveUi({ [FILTER]: 'all', [SELECTED]: null })
  flush()
})

it('holds stored selection across cold refresh while a delayed InboxItems provider loads, then shows it', async ({
  onTestFinished,
}) => {
  store.start()
  onTestFinished(() => {
    store.stop()
    return registry.setLoaders({})
  })
  harness.sources.at(-1)!.open()
  const [delayed, setDelayed] = createSignal<InboxItemsValue>(undefined)
  await registry.setLoaders({
    'extensions/checks/web.solid.tsx': async () => ({
      default: { provides: [provide(InboxItems, () => delayed)] },
    }),
  })
  receiveUi({
    [FILTER]: 'all',
    [SELECTED]: { key: 'checks:42', at: 500, open: true },
  })
  const container = renderSolid(() => (
    <>
      <WaitingLink />
      <InboxSurface />
    </>
  ))
  await sendDocs([ask(1, 100)], [todo(1, 200)])
  flush()
  await uiState.flush()
  await settle()

  expect(container.querySelector('[data-inbox-loading="checks:42"]')).not.toBeNull()
  expect(container.querySelector('[data-inbox-item]')).toBeNull()
  expect(container.querySelector('[aria-current="true"]')).toBeNull()
  expect(harness.writes).toEqual([])
  expect(uiState.get(SELECTED)).toEqual({ key: 'checks:42', at: 500, open: true })

  setDelayed([providedItem('checks:42', 500, 'Verify staging deploy')])
  flush()
  await uiState.flush()
  await settle()

  expect(container.querySelector('[data-inbox-loading]')).toBeNull()
  expect(container.querySelector('[data-provided-pane="checks:42"]')).not.toBeNull()
  expect(container.querySelector('[aria-current="true"]')?.getAttribute('data-inbox-row')).toBe(
    'checks:42',
  )
  expect(harness.writes).toEqual([])
})

it('shows loading then missing state for ?inbox=<key> without flashing an unrelated item, and handles settled cards', async ({
  onTestFinished,
}) => {
  store.start()
  onTestFinished(() => {
    store.stop()
    return registry.setLoaders({})
  })
  harness.sources.at(-1)!.open()
  const [delayed, setDelayed] = createSignal<InboxItemsValue>(undefined)
  await registry.setLoaders({
    'extensions/checks/web.solid.tsx': async () => ({
      default: { provides: [provide(InboxItems, () => delayed)] },
    }),
  })
  const container = renderSolid(() => (
    <>
      <WaitingLink />
      <InboxSurface />
    </>
  ))
  await sendDocs([ask(1, 100), ask(2, 150, { state: 'answered' })], [todo(1, 200)])
  flush()
  events.emit('inbox:open', { key: 'checks:missing' })
  flush()
  await settle()

  expect(container.querySelector('[data-inbox-loading="checks:missing"]')).not.toBeNull()
  expect(container.querySelector('[data-inbox-item]')).toBeNull()
  expect(container.querySelector('[aria-current="true"]')).toBeNull()

  setDelayed([])
  flush()
  await settle()

  const missing = container.querySelector('[data-inbox-missing="checks:missing"]')
  expect(missing).not.toBeNull()
  expect(missing?.textContent).toContain('checks:missing')
  expect(container.querySelector('[data-inbox-item]')).toBeNull()

  const dismiss = [...missing!.querySelectorAll('button')].find(
    (button) => button.textContent?.trim() === 'View waiting items',
  )!
  dismiss.click()
  flush()
  await settle()
  expect(container.querySelector('[data-inbox-item="1"]')).not.toBeNull()

  events.emit('inbox:open', { message: 2 })
  flush()
  await settle()
  const settledCard = container.querySelector('[data-inbox-missing="message:2"]')
  expect(settledCard?.textContent).toContain('Card #2 was already answered')
  expect(settledCard?.textContent).toContain('Open in branch #42')
})

it('preserves deliberate user selection and filter changes when a delayed deep link resolves later', async ({
  onTestFinished,
}) => {
  store.start()
  onTestFinished(() => {
    store.stop()
    return registry.setLoaders({})
  })
  harness.sources.at(-1)!.open()
  const [delayed, setDelayed] = createSignal<InboxItemsValue>(undefined)
  await registry.setLoaders({
    'extensions/checks/web.solid.tsx': async () => ({
      default: { provides: [provide(InboxItems, () => delayed)] },
    }),
  })
  const container = renderSolid(() => (
    <>
      <WaitingLink />
      <InboxSurface />
    </>
  ))
  await sendDocs([ask(1, 100)], [todo(1, 200)])
  flush()
  events.emit('inbox:open', { key: 'checks:slow' })
  flush()
  await settle()
  expect(container.querySelector('[data-inbox-loading="checks:slow"]')).not.toBeNull()

  container.querySelector<HTMLButtonElement>('[data-inbox-row="1"]')!.click()
  flush()
  await uiState.flush()
  await settle()
  expect(container.querySelector('[data-inbox-item="1"]')).not.toBeNull()

  setDelayed([providedItem('checks:slow', 300, 'Late check')])
  flush()
  await uiState.flush()
  await settle()
  expect(uiState.get(SELECTED)).toEqual({ key: 'message:1', at: 100, open: true })
  expect(container.querySelector('[data-inbox-item="1"]')).not.toBeNull()

  setDelayed(undefined)
  events.emit('inbox:open', { key: 'checks:stale' })
  flush()
  await settle()
  expect(container.querySelector('[data-inbox-loading="checks:stale"]')).not.toBeNull()

  const todoTab = [...container.querySelectorAll('button')].find((button) =>
    button.textContent?.includes('To-dos'),
  )!
  todoTab.click()
  flush()
  await uiState.flush()
  await settle()
  expect(uiState.get(FILTER)).toBe('todo')

  setDelayed([providedItem('checks:stale', 400, 'Stale link item')])
  flush()
  await uiState.flush()
  await settle()
  expect(uiState.get(FILTER)).toBe('todo')
  expect(container.querySelector('[data-inbox-item="todo:1"]')).not.toBeNull()
})

it('keeps question deep links on For you so extension items remain visible', async ({
  onTestFinished,
}) => {
  store.start()
  onTestFinished(() => {
    store.stop()
    return registry.setLoaders({})
  })
  harness.sources.at(-1)!.open()
  const items = (): InboxItemsValue => [providedItem('checks:7', 250, 'Canary status')]
  await registry.setLoaders({
    'extensions/checks/web.solid.tsx': async () => ({
      default: { provides: [provide(InboxItems, () => items)] },
    }),
  })
  receiveUi({ [FILTER]: 'todo', [SELECTED]: null })
  const container = renderSolid(() => (
    <>
      <WaitingLink />
      <InboxSurface />
    </>
  ))
  await sendDocs([ask(1, 100)], [todo(1, 200)])
  flush()
  await settle()

  events.emit('inbox:open', { message: 1 })
  flush()
  await settle()

  expect(uiState.get(FILTER)).toBe('all')
  expect(container.querySelector('[data-inbox-item="1"]')).not.toBeNull()
  expect(container.querySelector('[data-inbox-row="checks:7"]')).not.toBeNull()
})

it('never spins indefinitely when an InboxItems provider stays unresolved, and supports phone back navigation', async ({
  onTestFinished,
}) => {
  store.start()
  onTestFinished(() => {
    vi.useRealTimers()
    store.stop()
    return registry.setLoaders({})
  })
  harness.sources.at(-1)!.open()
  setViewport(false)
  const stalled = (): InboxItemsValue => undefined
  await registry.setLoaders({
    'extensions/stalled/web.solid.tsx': async () => ({
      default: { provides: [provide(InboxItems, () => stalled)] },
    }),
  })
  vi.useFakeTimers()
  const container = renderSolid(() => (
    <>
      <WaitingLink />
      <InboxSurface />
    </>
  ))
  flush()
  await vi.advanceTimersByTimeAsync(0)
  harness
    .server!.of(ROOT)!
    .send('doc', { kind: MessagesDoc.kind, value: { messages: [ask(1, 100)], next: 10 } })
  harness.server!.of(ROOT)!.send('doc', { kind: InboxDoc.kind, value: { items: [], next: 10 } })
  flush()
  receiveUi({ [SELECTED]: { key: 'stalled:1', at: UNLOADED, open: true } })
  flush()
  await vi.advanceTimersByTimeAsync(0)

  expect(container.querySelector('[data-inbox-loading="stalled:1"]')).not.toBeNull()
  expect(container.querySelector('button[aria-label="Back to the inbox"]')).not.toBeNull()

  await vi.advanceTimersByTimeAsync(LOAD_SETTLE_MS)
  flush()
  await vi.advanceTimersByTimeAsync(0)

  expect(container.querySelector('[data-inbox-loading]')).toBeNull()
  expect(container.querySelector('[data-inbox-missing="stalled:1"]')).not.toBeNull()

  container.querySelector<HTMLButtonElement>('button[aria-label="Back to the inbox"]')!.click()
  flush()
  await vi.advanceTimersByTimeAsync(0)
  expect(container.querySelector('[data-inbox-list]')).not.toBeNull()
  expect(container.querySelector('[data-inbox-row="1"]')).not.toBeNull()
})
