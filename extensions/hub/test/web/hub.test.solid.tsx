import type { ConversationId } from '@earendil-works/pi-durable'
import { createAgent } from '@ui-sdk/solid/agent'
import { flush, For } from 'solid-js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { FakeSource } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import type { Message, Source, UnreadAnswer } from '../../refs.ts'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  posts: [] as { path: string; args: unknown }[],
  hub: [] as Source[],
  answers: [] as UnreadAnswer[],
  seenError: false,
}))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const [{ createStore }, { createApi }, { createReads }, { createRegistry }, ui, fake] =
    await Promise.all([
      import('../../../../web/src/sdk/store.ts'),
      import('../../../../web/src/sdk/api.ts'),
      import('../../../../web/src/sdk/reads.ts'),
      import('../../../../web/src/sdk/registry.ts'),
      import('../../../../web/src/sdk/ui-state.ts'),
      import('../../../../test/web/fake-source.ts'),
    ])
  const subscriptions = fake.fakeSubscriptions(harness.sources)
  const fetch = fake.answerReadsWith(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = input as string
    if (!path.startsWith('/api/extensions/'))
      return subscriptions.handle(path, init) ?? Response.json({ ok: true })
    if (path === '/api/extensions/hub/actions/sources')
      return Response.json({ result: { sources: harness.hub, answers: harness.answers } })
    harness.posts.push({ path, args: (JSON.parse(init!.body as string) as { args: unknown }).args })
    if (path === '/api/extensions/hub/actions/seen') {
      if (harness.seenError) return Response.json({ error: 'Could not mark seen' }, { status: 503 })
      harness.answers = []
      return Response.json({ result: null })
    }
    return Response.json({ result: { id: 100 } })
  })
  const store = createStore({
    eventSource: (url) => {
      const stream = new fake.FakeSource(url)
      harness.sources.push(stream)
      return stream
    },
    fetch,
  })
  const api = createApi(store, { fetch })
  return {
    store,
    api,
    reads: createReads(api, store),
    registry: createRegistry(),
    uiState: ui.createUiState(async () => ({ ok: true, rev: 1 }), { delayMs: 0 }),
  }
})

import { registry, store, uiState } from '../../../../web/src/sdk/client.ts'
import { Reading } from '../../../inbox/reading.solid.tsx'
import { Waiting } from '../../../inbox/ui.solid.tsx'

const agent = createAgent()
const question: Message = {
  id: 5,
  from: 2 as Message['from'],
  text: '**Which layout?**',
  at: 0,
  to: 'user',
  reply: true,
  state: 'delivered',
  questions: [
    {
      text: 'Which layout?',
      kind: 'choice',
      options: [
        { label: 'Grid', key: 'a' },
        { label: 'List', key: 'b' },
      ],
    },
  ],
}
const career: Source = {
  key: 'career',
  label: 'career',
  url: 'http://127.0.0.1:4800',
  tailnetPort: 8801,
  urgent: false,
  messages: [question],
  items: [],
  titles: { 2: 'Résumé refresh' },
}
const shop: Source = {
  key: 'shop@laptop',
  label: 'shop',
  machine: 'laptop',
  url: 'https://laptop.example.ts.net:8802',
  offline: { since: 1 },
  urgent: true,
  messages: [],
  items: [{ id: 3, kind: 'todo', text: 'Renew the cert', owner: 'user', at: 2 }],
  titles: {},
}

beforeEach(async () => {
  vi.useFakeTimers()
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }))
  harness.sources.length = 0
  harness.posts.length = 0
  harness.hub = [career, shop]
  harness.answers = []
  harness.seenError = false
  uiState.restarted()
  uiState.receive({})
  store.start()
  harness.sources[0].open()
  await registry.setLoaders({
    'extensions/hub/web.solid.tsx': () => import('../../web.solid.tsx'),
  })
})
afterEach(() => {
  store.stop()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function mountInbox() {
  let waiting!: ReturnType<typeof Waiting>
  const view = renderSolid(() => {
    waiting = Waiting()
    return (
      <For each={waiting.all().slice(0, 1)} keyed={(entry) => entry.key}>
        {(entry) => <Reading entry={entry()} now={10} onBack={() => {}} phone={false} />}
      </For>
    )
  })
  return { view, all: () => waiting.all() }
}

async function press(label: string) {
  const control = agent.snapshot().find((entry) => !entry.offPage && entry.label === label)
  expect(control).toBeDefined()
  const result = agent.act({ steps: [{ ref: control!.ref, action: 'press' }] })
  await vi.advanceTimersByTimeAsync(100)
  flush()
  expect(await result).toMatchObject({ ok: true })
}

it("shows every source's entries in the Inbox and answers through hub/answer", async () => {
  const { view, all } = mountInbox()
  await vi.advanceTimersByTimeAsync(600)
  flush()
  expect(all().map((entry) => entry.key)).toEqual(['shop@laptop/todo:3', 'career/message:5'])
  expect(all()[0].source).toMatchObject({ label: 'shop', offline: { since: 1 }, urgent: true })

  harness.hub = [{ ...shop, offline: undefined, items: [] }, career]
  await vi.advanceTimersByTimeAsync(600)
  flush()
  expect(all().map((entry) => entry.key)).toEqual(['career/message:5'])
  expect(view.querySelector('[data-inbox-item]')?.getAttribute('data-inbox-item')).toBe(
    'career/message:5',
  )
  expect(view.textContent).toContain('Open in career #2')

  await press('Option 2 · List · question 1 · message 5')
  await press('Send: answer to message 5')
  await vi.advanceTimersByTimeAsync(3000)
  flush()
  expect(harness.posts).toEqual([
    {
      path: '/api/extensions/hub/actions/answer',
      args: {
        source: 'career',
        messageId: 5,
        answers: [{ question: 'Which layout?', answer: 'List' }],
      },
    },
  ])
})

it("opens a source's place in its own app, over loopback or the tailnet", async () => {
  const { all } = mountInbox()
  await vi.advanceTimersByTimeAsync(600)
  flush()
  const source = (key: string) => all().find((entry) => entry.source?.key === key)!.source!

  expect(source('career').open({ key: 'message:5' })).toBe(
    'http://127.0.0.1:4800/?inbox=message%3A5',
  )
  expect(source('career').open({ conversation: 2 as ConversationId })).toBe(
    'http://127.0.0.1:4800/?conversation=2',
  )

  vi.stubGlobal('location', new URL('https://hub.example.ts.net:8800/'))
  expect(source('career').open({ key: 'message:5' })).toBe(
    'https://hub.example.ts.net:8801/?inbox=message%3A5',
  )
  expect(source('shop@laptop').open({ key: 'todo:3' })).toBe(
    'https://laptop.example.ts.net:8802/?inbox=todo%3A3',
  )
  harness.hub = [{ ...career, tailnetPort: undefined }]
  await vi.advanceTimersByTimeAsync(600)
  flush()
  expect(source('career').open({ key: 'message:5' })).toBeUndefined()
})

it('shows a remote answer without linking to a local conversation and leaves it in place if Got it fails', async () => {
  harness.hub = [{ ...career, messages: [] }]
  harness.answers = [
    {
      source: 'career',
      label: 'career',
      conversation: 2 as ConversationId,
      name: '@ultimate',
      at: 2,
      summary: 'The résumé is ready.',
      asked: 'Can you update my résumé?',
    },
  ]
  const { view, all } = mountInbox()
  await vi.advanceTimersByTimeAsync(600)
  flush()
  expect(all()[0].key).toBe('career/answer:2')
  expect(all()[0].item?.conversation).toBeUndefined()
  expect(view.textContent).toContain('career @ultimate answered: The résumé is ready.')
  expect(view.querySelector('blockquote')?.textContent).toBe('Can you update my résumé?')
  expect(view.querySelector('a')?.href).toBe('http://127.0.0.1:4800/?conversation=2')

  harness.seenError = true
  await press('Got it')
  expect(view.querySelector('[role="alert"]')?.textContent).toContain('Could not mark seen')
  expect(all()).toHaveLength(1)

  harness.seenError = false
  await press('Got it')
  expect(harness.posts.at(-1)).toEqual({
    path: '/api/extensions/hub/actions/seen',
    args: { source: 'career', conversation: 2, at: 2 },
  })
  expect(all()).toHaveLength(0)
})
