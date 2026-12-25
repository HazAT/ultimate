import { settle } from '@ui-sdk/core/testing'
import { createAgent } from '@ui-sdk/solid/agent'
import { flush } from 'solid-js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { parseConversationId } from '../../../../lib/ids.shared.ts'
import { SOURCE_HEADER, UI_REVISION } from '../../../../shared/protocol.ts'
import type { UiUpdateRequest } from '../../../../shared/protocol.ts'
import type { FakeSource } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import type { UiWrite } from '../../../../web/src/sdk/ui-state.ts'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  calls: [] as { path: string; args: unknown; source: string | null }[],
  writes: [] as UiUpdateRequest['ops'],
  write: vi.fn<UiWrite>(),
  refuse: false,
  standing: undefined as (() => Promise<Response>) | undefined,
}))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { FakeSource, fakeSubscriptions } = await import('../../../../test/web/fake-source.ts')
  const subscriptions = fakeSubscriptions(harness.sources)
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = input as string
    if (path.startsWith('/api/extensions/') || path.includes('/submit')) {
      const source = new Headers(init?.headers).get(SOURCE_HEADER)
      harness.calls.push({
        path,
        args: init?.body ? (JSON.parse(init.body as string) as { args?: unknown }).args : null,
        source,
      })
      if (path === '/api/extensions/subagents/actions/standing') return harness.standing!()
      return harness.refuse
        ? Response.json({ error: 'Item #7 is already done' }, { status: 500 })
        : Response.json({ result: null })
    }
    return subscriptions.handle(path, init) ?? Response.json({ ok: true })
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

import { composerDraft, fillComposer } from '@/sdk/solid'
import { uiState } from '../../../../web/src/sdk/client.ts'
import { ItemActions } from '../../item.solid.tsx'
import type { Item } from '../../refs.ts'

const agent = createAgent()
const ultimate = parseConversationId(2)
const STANDING = '/api/extensions/subagents/actions/standing'

const item = (fields: Partial<Item>): Item => ({
  id: 7,
  kind: 'notice',
  text: 'Unknown extension: health',
  owner: 'user',
  at: 0,
  ...fields,
})

let rev = 0

beforeEach(() => {
  harness.calls.length = 0
  harness.writes.length = 0
  harness.refuse = false
  rev = 0
  harness.write.mockReset()
  harness.write.mockImplementation(async ({ ops }) => {
    harness.writes.push(...ops)
    return { ok: true, rev: ++rev }
  })
  harness.standing = async () => Response.json({ result: ultimate })
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
  fillComposer(ultimate, '')
  uiState.restarted()
  uiState.receive({ [UI_REVISION]: rev })
})

afterEach(async () => {
  await uiState.flush()
  fillComposer(ultimate, '')
  vi.unstubAllGlobals()
})

it('dismisses as whoever pressed, and keeps the card with the error when the action fails', async () => {
  const container = renderSolid(() => <ItemActions item={item({})} />)
  const press = async () => {
    const button = agent
      .snapshot()
      .find((entry) => !entry.offPage && entry.label === 'Dismiss #7: Unknown extension: health')!
    expect(await agent.act({ steps: [{ ref: button.ref, action: 'press' }] })).toMatchObject({
      ok: true,
    })
    await settle()
    flush()
  }
  await press()
  expect(harness.calls).toEqual([
    { path: '/api/extensions/inbox/actions/done', args: { id: 7 }, source: 'agent' },
  ])
  expect(container.querySelector('[role="alert"]')).toBeNull()

  harness.refuse = true
  container.querySelector<HTMLButtonElement>('button')!.click()
  await settle()
  flush()
  expect(harness.calls.at(-1)).toMatchObject({ args: { id: 7 }, source: 'person' })
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    'Item #7 is already done',
  )
  expect(container.querySelector('[data-inbox-actions="7"] button')?.textContent).toContain(
    'Dismiss',
  )

  harness.refuse = false
  await press()
  expect(container.querySelector('[role="alert"]')).toBeNull()
})

it('offers Done or Dismiss alongside Send to @ultimate on every inbox item kind', () => {
  for (const [id, kind, first] of [
    [7, 'todo', 'Done #7: Unknown extension: health'],
    [8, 'notice', 'Dismiss #8: Unknown extension: health'],
    [9, 'failure', 'Dismiss #9: Unknown extension: health'],
  ] as const) {
    const container = renderSolid(() => <ItemActions item={item({ id, kind })} />)
    const labels = [...container.querySelectorAll('button')].map((button) =>
      button.getAttribute('aria-label'),
    )
    expect(labels).toEqual([first, `Send #${id} to @ultimate`])
  }
})

it('prefills @ultimate’s composer and switches there without submitting or starting a thread', async () => {
  const container = renderSolid(() => <ItemActions item={item({ kind: 'todo' })} />)
  const send = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Send #7 to @ultimate"]',
  )!
  send.click()
  await settle()
  await uiState.flush()
  flush()

  expect(harness.calls).toEqual([{ path: STANDING, args: { name: 'ultimate' }, source: 'person' }])
  expect(composerDraft(ultimate).text).toBe('Help me with to-do #7: Unknown extension: health\n')
  expect(harness.writes).toContainEqual(
    expect.objectContaining({ key: 'shell.surface', value: 'agent', who: 'person' }),
  )
  expect(harness.writes).toContainEqual(
    expect.objectContaining({ key: 'shell.conversation', value: ultimate, who: 'person' }),
  )
})

it('records an agent press as the agent, guards double clicks, and surfaces failures inline', async () => {
  let release!: () => void
  harness.standing = () =>
    new Promise((resolve) => {
      release = () => resolve(Response.json({ result: ultimate }))
    })
  const container = renderSolid(() => (
    <ItemActions item={item({ kind: 'failure', conversation: parseConversationId(14) })} />
  ))
  const send = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Send #7 to @ultimate"]',
  )!
  send.click()
  await settle()
  flush()
  expect(send.disabled).toBe(true)
  send.click()
  expect(harness.calls.filter((call) => call.path === STANDING)).toHaveLength(1)

  release()
  await settle()
  await uiState.flush()
  flush()
  expect(send.disabled).toBe(false)
  expect(composerDraft(ultimate).text).toBe(
    'Regarding failed run #7 (in #14): Unknown extension: health\n',
  )

  harness.calls.length = 0
  harness.writes.length = 0
  fillComposer(ultimate, '')
  harness.standing = async () =>
    Response.json({ error: 'Standing agent unavailable' }, { status: 500 })
  const button = agent
    .snapshot()
    .find((entry) => !entry.offPage && entry.label === 'Send #7 to @ultimate')!
  expect(await agent.act({ steps: [{ ref: button.ref, action: 'press' }] })).toMatchObject({
    ok: true,
  })
  await settle()
  await uiState.flush()
  flush()

  expect(harness.calls).toEqual([{ path: STANDING, args: { name: 'ultimate' }, source: 'agent' }])
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    'Standing agent unavailable',
  )
  expect(harness.writes).toEqual([])
  expect(composerDraft(ultimate).text).toBe('')
})
