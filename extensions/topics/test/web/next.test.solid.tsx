import { settle } from '@ui-sdk/core/testing'
import { createAgent } from '@ui-sdk/solid/agent'
import { flush } from 'solid-js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { parseConversationId, parseEntryId } from '../../../../lib/ids.shared.ts'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  server: undefined as ReturnType<typeof fakeSubscriptions> | undefined,
  posts: [] as { path: string; args: unknown; source: string | null }[],
  rejectCounts: false,
}))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const subscriptions = (harness.server = fakeSubscriptions(harness.sources))
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = input as string
    const answered = subscriptions.handle(path, init)
    if (answered) return answered
    if (path === '/api/models')
      return Response.json({
        providers: [{ id: 'faux', name: 'Faux' }],
        models: [{ provider: 'faux', id: 'faux-1', available: true }],
      })
    harness.posts.push({
      path,
      args: init?.body ? (JSON.parse(init.body as string) as { args?: unknown }).args : undefined,
      source: new Headers(init?.headers).get('x-ultimate-source'),
    })
    return harness.rejectCounts
      ? Response.json({ error: 'offline' }, { status: 500 })
      : Response.json({ result: { counted: true } })
  }
  const store = createStore({
    eventSource: (url) => {
      const source = new FakeSource(url)
      harness.sources.push(source)
      return source
    },
    fetch,
  })
  const api = createApi(store, { fetch })
  return {
    store,
    api,
    reads: createReads(api, store),
    registry: createRegistry(),
    uiState: createUiState(undefined),
  }
})

import { Composer } from '../../../../web/src/app/composer.solid.tsx'
import { getDraft, setDraftText } from '../../../../web/src/app/drafts.ts'
import { registry, store } from '../../../../web/src/sdk/client.ts'
import { NextDoc } from '../../refs.ts'
import topicsWeb from '../../web.solid.tsx'

const id = parseConversationId(7)
const agent = createAgent()
const counted = () =>
  harness.posts
    .filter((post) => post.path.endsWith('/topics/actions/nextSeen'))
    .map(({ args, source }) => [args, source])

beforeEach(async () => {
  harness.sources.length = 0
  harness.posts.length = 0
  harness.rejectCounts = false
  localStorage.clear()
  setDraftText(getDraft(id), '')
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
  await registry.setLoaders({
    'extensions/topics/web.solid.tsx': async () => ({ default: topicsWeb }),
  })
  store.start()
  harness.sources[0].open()
})
afterEach(() => {
  store.stop()
  vi.unstubAllGlobals()
})

async function show(suggestion?: { after: number; text: string }, lastInput = 1) {
  store.show(id)
  await settle()
  harness.server!.of(id)!.send('view', {
    conversation: { id },
    entries: [
      {
        id: parseEntryId(lastInput),
        conversationId: id,
        kind: 'pi.user',
        data: {},
        model: [{ role: 'user', content: 'go on', timestamp: 1 }],
      },
    ],
    docs: {
      'pi.agent': { model: { provider: 'faux', modelId: 'faux-1' } },
    },
  })
  await store.refreshModels()
  const container = renderSolid(() => <Composer />)
  await settle()
  harness.server!.of(id)!.send('doc', {
    kind: NextDoc.kind,
    value: suggestion ? { suggestion } : {},
  })
  await settle()
  flush()
  const box = container.querySelector<HTMLTextAreaElement>('#composer-input')!
  const tab = async () => {
    box.focus()
    const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    box.dispatchEvent(event)
    await settle()
    flush()
    return event.defaultPrevented
  }
  return { box, tab }
}

it('Tab puts the suggestion in the empty box without sending it, and counts it for the person', async () => {
  const { box, tab } = await show({ after: 5, text: 'ship it' })
  expect(box.placeholder).toBe('ship it')
  expect(counted()).toEqual([[{ conversation: id, after: 5 }, 'app']])
  expect(await tab()).toBe(true)
  expect(box.value).toBe('ship it')
  expect(counted().at(-1)).toEqual([{ conversation: id, after: 5, accepted: true }, 'person'])
  expect(harness.posts.some((post) => post.path.endsWith('/submit'))).toBe(false)
  expect(await tab()).toBe(false)
})

it('fills the box as the agent when an agent accepts, and also when counting fails', async () => {
  const { box } = await show({ after: 5, text: 'ship it' })
  harness.rejectCounts = true
  const result = await agent.act({ steps: [{ ref: 'Use the suggested prompt', action: 'press' }] })
  await settle()
  flush()
  expect(result.ok).toBe(true)
  expect(box.value).toBe('ship it')
  expect(counted().at(-1)?.[1]).toBe('agent')
})

it.each([
  ['there is none', undefined, 1],
  ['a newer input overtook it', { after: 5, text: 'ship it' }, 6],
])('leaves Tab and the placeholder alone when %s', async (_why, suggestion, lastInput) => {
  const { box, tab } = await show(suggestion, lastInput)
  expect(box.placeholder).not.toBe('ship it')
  expect(await tab()).toBe(false)
  expect(box.value).toBe('')
  expect(counted()).toEqual([])
})
