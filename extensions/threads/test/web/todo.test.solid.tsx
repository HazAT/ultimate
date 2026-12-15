import { settle } from '@ui-sdk/core/testing'
import { createAgent } from '@ui-sdk/solid/agent'
import { flush } from 'solid-js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { parseConversationId } from '../../../../lib/ids.shared.ts'
import { UI_REVISION } from '../../../../shared/protocol.ts'
import type { UiUpdateRequest } from '../../../../shared/protocol.ts'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import type { UiWrite } from '../../../../web/src/sdk/ui-state.ts'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  server: undefined as ReturnType<typeof fakeSubscriptions> | undefined,
  writes: [] as UiUpdateRequest['ops'],
  write: vi.fn<UiWrite>(),
  calls: [] as { path: string; args: unknown; source: string | null }[],
  start: undefined as (() => Promise<Response>) | undefined,
}))

vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { answerReadsWith } = await import('../../../../test/web/fake-source.ts')
  const { SOURCE_HEADER } = await import('../../../../shared/protocol.ts')
  const fetch = answerReadsWith(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path =
      typeof input === 'string' ? input : input instanceof Request ? input.url : input.href
    if (path.startsWith('/api/extensions/') || path.includes('/submit')) {
      harness.calls.push({
        path,
        args: init?.body ? (JSON.parse(init.body as string) as { args?: unknown }).args : null,
        source: new Headers(init?.headers).get(SOURCE_HEADER),
      })
      if (path === '/api/extensions/subagents/actions/standing') return Response.json({ result: 2 })
      if (path === '/api/extensions/threads/actions/start') return harness.start!()
    }
    return harness.server?.handle(path, init) ?? Response.json({ ok: true })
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
    reads: createReads(api, store),
    registry: createRegistry(),
    uiState: createUiState(harness.write),
  }
})

import { registry, store, uiState } from '../../../../web/src/sdk/client.ts'
import { ExtensionName } from '@/sdk/solid'
import { ItemActions } from '../../../inbox/item.solid.tsx'
import type { Item } from '../../../inbox/refs.ts'
import threadsWeb from '../../web.solid.tsx'

const agent = createAgent()
harness.server = fakeSubscriptions(harness.sources)

const ultimate = parseConversationId(2)
const createdThread = parseConversationId(99)
const START = '/api/extensions/threads/actions/start'
const STANDING = '/api/extensions/subagents/actions/standing'

const item = (fields: Partial<Item>): Item => ({
  id: 7,
  kind: 'todo',
  text: 'Fix the build',
  owner: 'user',
  at: 0,
  ...fields,
})

let rev = 0

beforeEach(async () => {
  harness.writes.length = 0
  harness.calls.length = 0
  rev = 0
  harness.write.mockReset()
  harness.write.mockImplementation(async ({ ops }) => {
    harness.writes.push(...ops)
    return { ok: true, rev: ++rev }
  })
  harness.start = async () => Response.json({ result: { id: createdThread } })
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
  await registry.setLoaders({
    'extensions/threads/web.solid.tsx': async () => ({ default: threadsWeb }),
  })
  uiState.restarted()
  uiState.receive({ [UI_REVISION]: rev })
  store.start()
  harness.sources.at(-1)!.open()
  harness.sources
    .at(-1)!
    .send('conversations', [{ id: ultimate, busy: false, title: '@ultimate', label: 'agent' }])
  store.show(ultimate)
  await settle()
})

afterEach(async () => {
  await uiState.flush()
  store.stop()
  vi.unstubAllGlobals()
})

const mount = async (fields: Partial<Item>) => {
  const view = renderSolid(() => (
    <ExtensionName value="inbox">
      <ItemActions item={item(fields)} />
    </ExtensionName>
  ))
  await settle()
  flush()
  return view
}

const threadButton = (view: HTMLElement) =>
  [...view.querySelectorAll('button')].find((b) => b.textContent?.includes('in a thread'))!

const labels = (view: HTMLElement) =>
  [...view.querySelectorAll('button')].map((button) => button.textContent?.trim())

it('offers Ask in a thread on a to-do of the user', async () => {
  expect(labels(await mount({}))).toContain('Ask in a thread')
})

it('offers Work in a thread on a to-do of @ultimate', async () => {
  expect(labels(await mount({ owner: 'ultimate' }))).toContain('Work in a thread')
})

it('offers no thread on a notice', async () => {
  expect(labels(await mount({ kind: 'notice' })).join()).not.toContain('thread')
})

it('starts a thread of @ultimate as the person without waking the conversation', async () => {
  const view = await mount({})
  const button = [...view.querySelectorAll('button')].find((b) =>
    b.textContent?.includes('Ask in a thread'),
  )!
  expect(button.getAttribute('aria-label')).toBe('Ask @ultimate to help with #7 in a thread')
  button.click()
  await settle()
  await uiState.flush()
  flush()
  expect(harness.calls).toEqual([
    { path: STANDING, args: { name: 'ultimate' }, source: 'person' },
    {
      path: START,
      args: { source: ultimate, text: 'Help me with to-do #7: Fix the build' },
      source: 'person',
    },
  ])
  const written = (key: string) => harness.writes.find((op) => op.key === key)
  expect(written('ext.threads.open')).toMatchObject({
    value: { [ultimate]: createdThread },
    who: 'person',
  })
  expect(written('shell.surface')).toMatchObject({ value: 'agent' })
  expect(written('shell.conversation')).toMatchObject({ value: ultimate })
  expect(written('shell.panelOpen')).toMatchObject({ value: true })
  expect(written('shell.panel')).toMatchObject({ value: 'threads' })
  expect(harness.writes.every((op) => op.who === 'person')).toBe(true)
})

it('records an agent press as the agent', async () => {
  await mount({ owner: 'ultimate' })
  const button = agent
    .snapshot()
    .find((row) => !row.offPage && row.label?.endsWith('#7 in a thread'))!
  expect(await agent.act({ steps: [{ ref: button.ref, action: 'press' }] })).toMatchObject({
    ok: true,
  })
  await settle()
  await uiState.flush()
  flush()
  expect(harness.calls.at(-1)).toMatchObject({
    path: START,
    args: { text: 'Work on to-do #7: Fix the build' },
    source: 'agent',
  })
  expect(harness.writes.length).toBeGreaterThan(0)
  expect(harness.writes.every((op) => op.who === 'agent')).toBe(true)
})

it('starts one thread on a double click', async () => {
  let release!: () => void
  harness.start = () =>
    new Promise((resolve) => {
      release = () => resolve(Response.json({ result: { id: createdThread } }))
    })
  const view = await mount({})
  const button = threadButton(view)
  button.click()
  await settle()
  flush()
  button.click()
  await settle()
  flush()
  expect(harness.calls.filter((call) => call.path === START)).toHaveLength(1)
  expect(button.disabled).toBe(true)
  release()
  await settle()
  await uiState.flush()
  flush()
  expect(harness.calls.filter((call) => call.path === START)).toHaveLength(1)
})

it('shows a failed start under the buttons, navigates nowhere and allows a retry', async () => {
  harness.start = async () =>
    Response.json({ error: 'has no finished turn to fork yet' }, { status: 500 })
  const view = await mount({})
  const button = threadButton(view)
  button.click()
  await settle()
  await uiState.flush()
  flush()
  expect(view.querySelector('[role="alert"]')?.textContent).toContain('no finished turn')
  expect(harness.writes).toEqual([])
  expect(button.disabled).toBe(false)
})
