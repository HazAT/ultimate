import type { ConversationId } from '@earendil-works/pi-durable'
import { createAgent } from '@ui-sdk/solid/agent'
import { createSignal, flush, For } from 'solid-js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { FakeSource } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import type { Message } from '../../../messages/refs.ts'
import type { Entry } from '../../items.web.ts'
import type { InboxSource } from '../../points.web.ts'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  actions: [] as string[],
  server: undefined as
    | undefined
    | ReturnType<typeof import('../../../../test/web/fake-source.ts').fakeSubscriptions>,
}))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const [{ createStore }, { createApi }, { createUiState }, { createRegistry }, fake] =
    await Promise.all([
      import('../../../../web/src/sdk/store.ts'),
      import('../../../../web/src/sdk/api.ts'),
      import('../../../../web/src/sdk/ui-state.ts'),
      import('../../../../web/src/sdk/registry.ts'),
      import('../../../../test/web/fake-source.ts'),
    ])
  const server = fake.fakeSubscriptions(harness.sources)
  harness.server = server
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = input as string
    if (!path.startsWith('/api/extensions/'))
      return server.handle(path, init) ?? Response.json({ ok: true })
    harness.actions.push(path)
    return Response.json({ result: { id: 100 } })
  }
  const store = createStore({
    eventSource: (url) => {
      const stream = new fake.FakeSource(url)
      harness.sources.push(stream)
      return stream
    },
    fetch,
  })
  return {
    store,
    api: createApi(store, { fetch }),
    uiState: createUiState(async () => ({ ok: true, rev: 1 }), { delayMs: 0 }),
    registry: createRegistry(),
  }
})

import { store, uiState } from '../../../../web/src/sdk/client.ts'
import { CARDS_KEY } from '../../../messages/card-state.web.ts'
import { MessagesDoc } from '../../../messages/refs.ts'
import { CrossSurfaceDraftSweep } from '../../../messages/sweep.solid.tsx'
import { inboxItems } from '../../items.web.ts'
import { Reading } from '../../reading.solid.tsx'

const agent = createAgent()
const message: Message = {
  id: 5,
  from: 2 as Message['from'],
  text: '**Where should it sit?**\n\nPick one.',
  at: 0,
  to: 'user',
  reply: true,
  state: 'delivered',
  questions: [
    {
      text: 'Where should it sit?',
      kind: 'choice',
      options: [
        { label: 'Sidebar', key: 'a' },
        { label: 'Status line', key: 'b' },
      ],
    },
    { text: 'Land it?', kind: 'confirm' },
  ],
}

const calls: unknown[][] = []
const career = (fields: Partial<InboxSource> = {}): InboxSource => ({
  key: 'career',
  label: 'career',
  messages: [message],
  items: [],
  titles: { 2: 'Résumé refresh' },
  open: ({ conversation }) => `http://127.0.0.1:4800/?conversation=${conversation}`,
  answer: async (...args) => calls.push(['answer', ...args]),
  dismiss: async (...args) => calls.push(['dismiss', ...args]),
  done: async (...args) => calls.push(['done', ...args]),
  ask: async (...args) => {
    calls.push(['ask', ...args])
    return { conversation: 9 as ConversationId }
  },
  ...fields,
})

beforeEach(async () => {
  vi.useFakeTimers()
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }))
  harness.sources.length = 0
  harness.actions.length = 0
  calls.length = 0
  uiState.restarted()
  uiState.receive({})
  store.start()
  harness.sources[0].open()
  await vi.advanceTimersByTimeAsync(10)
})
afterEach(() => {
  store.stop()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const show = (entry: Entry) =>
  renderSolid(() => (
    <>
      <CrossSurfaceDraftSweep />
      <Reading entry={entry} now={0} onBack={() => {}} phone={false} />
    </>
  ))

async function press(label: string) {
  const control = agent.snapshot().find((entry) => !entry.offPage && entry.label === label)
  expect(control).toBeDefined()
  const result = agent.act({ steps: [{ ref: control!.ref, action: 'press' }] })
  await vi.advanceTimersByTimeAsync(100)
  flush()
  expect(await result).toMatchObject({ ok: true })
}

const answeredHere = async () => {
  await vi.advanceTimersByTimeAsync(10)
  harness.server!.of(1)!.send('doc', {
    kind: MessagesDoc.kind,
    value: { next: 6, messages: [{ ...message, state: 'answered' }] },
  })
  await vi.advanceTimersByTimeAsync(10)
  flush()
}

it('renders a source question through the same answer card as a local one', async () => {
  const local = inboxItems([message])[0]
  const remote = inboxItems([], [], [], [career()])[0]
  expect(remote.key).toBe('career/message:5')
  const [entry, setEntry] = createSignal(local)
  const view = renderSolid(() => (
    <For each={[entry()]} keyed={(shown) => shown.key}>
      {(shown) => <Reading entry={shown()} now={0} onBack={() => {}} phone={false} />}
    </For>
  ))
  const card = () =>
    view
      .querySelector('[data-questions-card]')!
      .outerHTML.replaceAll('career/message:5', 'message:5')
  const localCard = card()
  setEntry(remote)
  flush()
  expect(view.querySelector('[data-inbox-item]')?.getAttribute('data-inbox-item')).toBe(
    'career/message:5',
  )
  expect(card()).toBe(localCard)
  expect(view.textContent).toContain('Open in career #2')
})

it('answers a source question through its source and keeps its draft from the local sweep', async () => {
  show(inboxItems([], [], [], [career()])[0])
  await answeredHere()
  await press('Option 2 · Status line · question 1 · message 5')
  await vi.advanceTimersByTimeAsync(1000)
  expect(Object.keys(uiState.get(CARDS_KEY) as object)).toEqual(['career/message:5'])
  await press('Send 1 of 2: answer to message 5')
  await vi.advanceTimersByTimeAsync(3000)
  flush()
  expect(calls).toEqual([
    ['answer', 5, { answers: [{ question: 'Where should it sit?', answer: 'Status line' }] }, true],
  ])
  expect(harness.actions).toEqual([])
  expect(uiState.get(CARDS_KEY)).toEqual({})
})

it('dismisses a source question through its source, never the local action', async () => {
  show(inboxItems([], [], [], [career()])[0])
  await press('Dismiss message 5')
  expect(calls).toEqual([['dismiss', 5]])
  expect(harness.actions).toEqual([])
})

it("asks a source's own @ultimate with a pointer and goes there in this window, never the local @ultimate", async () => {
  const opened: [string | undefined, string | undefined][] = []
  vi.stubGlobal('open', (url?: string, target?: string) => opened.push([url, target]))
  const todo = {
    id: 3,
    kind: 'todo' as const,
    text: 'Renew the domain',
    owner: 'user' as const,
    at: 0,
  }
  const source = career({ items: [{ ...todo, conversation: 4 as ConversationId }] })
  const [question, item] = inboxItems([], [], [], [source])
  show(question)
  await press("Ask career's @ultimate about message 5")
  show(item)
  await press("Ask career's @ultimate to help with #3")
  expect(calls).toEqual([
    [
      'ask',
      'About your open question to me, message 5 from #2:\n\n**Where should it sit?**\n\nPick one.\n\nIts questions:\n- Where should it sit?: (a) Sidebar; (b) Status line\n- Land it?',
    ],
    ['ask', 'Help me with to-do #3 in your Inbox (from #4): Renew the domain'],
  ])
  expect(harness.actions).toEqual([])
  expect(opened).toEqual([
    ['http://127.0.0.1:4800/?conversation=9', '_self'],
    ['http://127.0.0.1:4800/?conversation=9', '_self'],
  ])
})

it("opens a source's @ultimate in a new tab on a mod-click", async () => {
  const tab = { opener: {}, location: { href: '' }, close: vi.fn<() => void>() }
  const opened: [string | undefined, string | undefined][] = []
  vi.stubGlobal('open', (url?: string, target?: string) => (opened.push([url, target]), tab))
  const view = show(inboxItems([], [], [], [career()])[0])
  view
    .querySelector<HTMLElement>('[aria-label="Ask career\'s @ultimate about message 5"]')!
    .dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }))
  await vi.advanceTimersByTimeAsync(100)
  expect(opened).toEqual([['', '_blank']])
  expect(tab).toMatchObject({
    opener: null,
    location: { href: 'http://127.0.0.1:4800/?conversation=9' },
  })
  expect(tab.close).not.toHaveBeenCalled()
})
