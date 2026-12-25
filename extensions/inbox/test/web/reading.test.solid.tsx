import { settle } from '@ui-sdk/core/testing'
import { flush } from 'solid-js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { parseConversationId } from '../../../../lib/ids.shared.ts'
import { SOURCE_HEADER, UI_REVISION } from '../../../../shared/protocol.ts'
import type { UiUpdateRequest } from '../../../../shared/protocol.ts'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import type { UiWrite } from '../../../../web/src/sdk/ui-state.ts'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  server: undefined as ReturnType<typeof fakeSubscriptions> | undefined,
  calls: [] as { path: string; args: unknown; source: string | null }[],
  writes: [] as UiUpdateRequest['ops'],
  write: vi.fn<UiWrite>(),
}))

vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path =
      typeof input === 'string' ? input : input instanceof Request ? input.url : input.href
    if (path.startsWith('/api/extensions/') || path.includes('/submit')) {
      harness.calls.push({
        path,
        args: init?.body ? (JSON.parse(init.body as string) as { args?: unknown }).args : null,
        source: new Headers(init?.headers).get(SOURCE_HEADER),
      })
      if (path === '/api/extensions/subagents/actions/standing') return Response.json({ result: 2 })
    }
    return harness.server?.handle(path, init) ?? Response.json({ ok: true })
  }
  const store = createStore({
    eventSource: (url) => {
      const stream = new FakeSource(url)
      harness.sources.push(stream)
      return stream
    },
    fetch,
  })
  const api = createApi(store, { fetch })
  return { store, api, registry: createRegistry(), uiState: createUiState(harness.write) }
})

import { composerDraft, fillComposer, ROOT } from '@/sdk/solid'
import { store, uiState } from '../../../../web/src/sdk/client.ts'
import type { Message } from '../../../messages/refs.ts'
import { StandingDoc } from '../../../subagents/refs.ts'
import type { Entry } from '../../items.web.ts'
import { Reading } from '../../reading.solid.tsx'

harness.server = fakeSubscriptions(harness.sources)

const ultimate = parseConversationId(2)
const branch = parseConversationId(42)

let rev = 0

beforeEach(async () => {
  harness.calls.length = 0
  harness.writes.length = 0
  rev = 0
  harness.write.mockReset()
  harness.write.mockImplementation(async ({ ops }) => {
    harness.writes.push(...ops)
    return { ok: true, rev: ++rev }
  })
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
  fillComposer(ultimate, '')
  uiState.restarted()
  uiState.receive({ [UI_REVISION]: rev })
  store.start()
  harness.sources.at(-1)!.open()
  await settle()
})

afterEach(async () => {
  await uiState.flush()
  store.stop()
  fillComposer(ultimate, '')
  vi.unstubAllGlobals()
})

const question = (from: typeof branch): Entry => ({
  key: 'message:12',
  at: 100,
  message: {
    id: 12,
    from,
    to: 'user',
    text: '**Pick the rollout plan**\n\nMore details.',
    at: 100,
    reply: true,
    state: 'delivered',
  } satisfies Message,
})

const seedStanding = async () => {
  await settle()
  harness.server!.of(ROOT)?.send('doc', {
    kind: StandingDoc.kind,
    value: { ultimate },
  })
  flush()
  await settle()
}

it('prefills @ultimate’s composer from a branch question and switches there without submitting', async () => {
  const container = renderSolid(() => (
    <Reading entry={question(branch)} now={200} onBack={() => {}} phone={false} />
  ))
  await seedStanding()

  const send = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Send message #12 to @ultimate"]',
  )!
  expect(send).not.toBeNull()
  send.click()
  await settle()
  await uiState.flush()
  flush()

  expect(harness.calls).toEqual([
    {
      path: '/api/extensions/subagents/actions/standing',
      args: { name: 'ultimate' },
      source: 'person',
    },
  ])
  expect(composerDraft(ultimate).text).toBe(
    'Regarding message #12 from #42: Pick the rollout plan\n',
  )
  expect(harness.writes).toContainEqual(
    expect.objectContaining({ key: 'shell.surface', value: 'agent', who: 'person' }),
  )
  expect(harness.writes).toContainEqual(
    expect.objectContaining({ key: 'shell.conversation', value: ultimate, who: 'person' }),
  )
})

it('omits Send to @ultimate when @ultimate itself asked the question', async () => {
  const container = renderSolid(() => (
    <Reading entry={question(ultimate)} now={200} onBack={() => {}} phone={false} />
  ))
  await seedStanding()

  expect(container.querySelector('button[aria-label="Send message #12 to @ultimate"]')).toBeNull()
})

it('offers Send to @ultimate on a provided inbox item', async () => {
  const entry: Entry = {
    key: 'shell:9',
    at: 100,
    item: {
      key: 'shell:9',
      at: 100,
      conversation: branch,
      tag: 'shell',
      title: 'Run database check',
      pane: null,
    },
  }
  const container = renderSolid(() => (
    <Reading entry={entry} now={200} onBack={() => {}} phone={false} />
  ))
  await seedStanding()

  const send = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Send shell:9 to @ultimate"]',
  )!
  expect(send).not.toBeNull()
  send.click()
  await settle()
  await uiState.flush()
  flush()

  expect(composerDraft(ultimate).text).toBe('Regarding shell (in #42): Run database check\n')
})
