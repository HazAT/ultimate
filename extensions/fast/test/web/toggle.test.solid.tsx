import { settle } from '@ui-sdk/core/testing'
import { createAgent } from '@ui-sdk/solid/agent'
import { flush } from 'solid-js'
import { beforeEach, expect, it, vi } from 'vitest'
import type { StreamedView } from '../../../../shared/protocol.ts'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { allowAgentNameCollisions, renderSolid } from '../../../../test/web/solid-dom-setup.ts'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  requests: [] as { name: string; body: unknown; source: string | null }[],
  models: [] as string[],
  write: undefined as Promise<Response> | undefined,
  refresh: undefined as Promise<Response> | undefined,
  server: undefined as ReturnType<typeof fakeSubscriptions> | undefined,
}))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const subscriptions = (harness.server = fakeSubscriptions(harness.sources))
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    if (input === '/api/models')
      return Response.json({
        models: [{ provider: 'openai-codex', id: 'gpt-test', available: true }],
      })
    if (input === '/api/extensions/models/actions/families')
      return Response.json({ result: { families: [] } })
    const match = /^\/api\/extensions\/(?:fast|models)\/actions\/(\w+)$/.exec(input as string)
    if (!match) return subscriptions.handle(input as string, init) ?? Response.json({ ok: true })
    const { args } = JSON.parse(init?.body as string) as {
      args: { model: string; on: boolean } | null
    }
    harness.requests.push({
      name: match[1],
      body: args,
      source: new Headers(init?.headers).get('x-ultimate-source'),
    })
    if (match[1] === 'status' && harness.refresh) return harness.refresh
    if (match[1] === 'set' && harness.write) return harness.write
    if (match[1] === 'set' && args)
      harness.models = args.on
        ? [...harness.models, args.model]
        : harness.models.filter((model) => model !== args.model)
    return Response.json({ result: { models: harness.models, project: false } })
  }
  const { answerReadsWith } = await import('../../../../test/web/fake-source.ts')
  const pageFetch = answerReadsWith(fetch)
  const store = createStore({
    eventSource: (url) => {
      const source = new FakeSource(url)
      harness.sources.push(source)
      return source
    },
    fetch: pageFetch,
  })
  const api = createApi(store, { fetch: pageFetch })
  return {
    store,
    api,
    reads: createReads(api, store),
    registry: createRegistry(),
    uiState: createUiState(undefined),
  }
})

import { registry, store } from '../../../../web/src/sdk/client.ts'
import { ModelControl } from '../../../models/toolbar.solid.tsx'
import { FamilyPopover } from '../../../models/ui.solid.tsx'
import fast from '../../web.solid.tsx'
import { FastToggle } from '../../toggle.solid.tsx'

const conversation = () =>
  ({
    conversation: { id: 1 },
    entries: [],
    docs: { 'pi.agent': { model: { provider: 'openai-codex', modelId: 'gpt-test' } } },
  }) as unknown as StreamedView

const agent = createAgent()
beforeEach(async ({ onTestFinished }) => {
  harness.sources.length = 0
  harness.requests.length = 0
  harness.models = []
  harness.write = undefined
  harness.refresh = undefined
  store.show(1 as never)
  store.start()
  onTestFinished(() => store.stop())
  harness.sources[0].open()
  await registry.setLoaders({ 'extensions/fast/web.solid.tsx': async () => ({ default: fast }) })
  await store.refreshModels()
  harness.server!.of(1)!.send('view', conversation())
})

const toggle = () =>
  agent.snapshot().find((entry) => !entry.offPage && entry.label === 'Fast mode')!
const turnOn = () =>
  agent.act({ steps: [{ ref: toggle().ref, action: 'setChecked', args: [true] }] })

it('sets Fast for the shown model from the model popover as the agent', async () => {
  renderSolid(() => <ModelControl />)
  await settle()
  harness.server!.of(1)!.send('doc', { kind: 'models.family', value: null })
  await settle()
  expect(toggle()).toBeUndefined()
  expect(
    (await agent.act({ steps: [{ ref: 'Model and thinking', action: 'setOpen', args: [true] }] }))
      .ok,
  ).toBe(true)
  await settle()
  expect(toggle()).toMatchObject({ component: 'switch', checked: false })
  expect((await turnOn()).ok).toBe(true)
  await settle()
  expect(harness.requests).toContainEqual({
    name: 'set',
    body: { model: 'openai-codex/gpt-test', on: true },
    source: 'agent',
  })
  expect(toggle().checked).toBe(true)
})

it('saves Fast with the family draft, without changing the model for everyone', async () => {
  const family = { name: 'review', model: 'openai-codex/gpt-test', color: 'violet', builtin: true }
  const view = { families: [family], assign: {}, users: [], errors: [], from: 'builtin' as const }
  const page = renderSolid(() => (
    <FamilyPopover family={family} view={view}>
      Review
    </FamilyPopover>
  ))
  await settle()
  expect(
    (await agent.act({ steps: [{ ref: 'Edit review model family', action: 'press' }] })).ok,
  ).toBe(true)
  await settle()
  page.querySelector<HTMLButtonElement>('[aria-label="Fast mode for this family"]')!.click()
  flush()
  expect(harness.requests.every((request) => request.name === 'status')).toBe(true)
  page.querySelector<HTMLButtonElement>('[aria-label="Save changes to review family"]')!.click()
  await settle()
  expect(harness.requests).toContainEqual({
    name: 'saveFamilies',
    source: 'person',
    body: {
      families: { review: { model: family.model, color: family.color, fast: true } },
      assign: {},
      unpin: [],
    },
  })
})

it('holds the stored Fast state while a write is pending and shows its rejection', async () => {
  const pending = Promise.withResolvers<Response>()
  harness.write = pending.promise
  const page = renderSolid(() => <FastToggle model="openai-codex/gpt-other" disabled={false} />)
  await settle()
  expect((await turnOn()).ok).toBe(true)
  flush()
  const button = page.querySelector('[aria-label="Fast mode"]')!
  expect(button.hasAttribute('data-pending')).toBe(true)
  expect(toggle()).toMatchObject({ checked: false, disabled: true })
  expect((await turnOn()).ok).toBe(false)
  expect(harness.requests.filter((call) => call.name === 'set')).toHaveLength(1)
  pending.resolve(Response.json({ error: 'Settings are read-only' }, { status: 500 }))
  await settle()
  flush()
  expect(button.hasAttribute('data-pending')).toBe(false)
  expect(toggle().checked).toBe(false)
  expect(page.textContent).toContain('Settings are read-only')
})

it('blocks another Fast write until the saved status has been read back', async () => {
  allowAgentNameCollisions('Both mounted copies exercise the shared read', 'Fast mode')
  renderSolid(() => <FastToggle model="openai-codex/gpt-other" disabled={false} />)
  await settle()
  expect(toggle().checked).toBe(false)
  const refresh = Promise.withResolvers<Response>()
  harness.refresh = refresh.promise
  const before = harness.requests.filter((call) => call.name === 'status').length
  expect((await turnOn()).ok).toBe(true)
  flush()
  expect(harness.requests.filter((call) => call.name === 'status')).toHaveLength(before + 1)
  expect(toggle()).toMatchObject({ checked: false, disabled: true })
  expect((await turnOn()).ok).toBe(false)
  const second = renderSolid(() => <FastToggle model="openai-codex/gpt-other" disabled={false} />)
  await settle()
  flush()
  expect(second.querySelector('[aria-label="Fast mode"]')?.hasAttribute('data-disabled')).toBe(true)
  expect(harness.requests.filter((call) => call.name === 'set')).toHaveLength(1)
  refresh.resolve(Response.json({ result: { models: harness.models, project: false } }))
  await settle()
  flush()
  expect(toggle().checked).toBe(true)
  expect(toggle().disabled).not.toBe(true)
  expect(second.querySelector('[aria-label="Fast mode"]')?.hasAttribute('data-disabled')).toBe(
    false,
  )
})
