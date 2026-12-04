import { settle } from '@ui-sdk/core/testing'
import { createAgent } from '@ui-sdk/solid/agent'
import { flush } from 'solid-js'
import { beforeEach, expect, it, vi } from 'vitest'
import { SOURCE_HEADER } from '../../../../shared/protocol.ts'
import type { ModelsResponse } from '../../../../shared/protocol.ts'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'

const harness = vi.hoisted(() => ({
  fetch: vi.fn<typeof fetch>(),
  sources: [] as FakeSource[],
}))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { answerReadsWith } = await import('../../../../test/web/fake-source.ts')
  const pageFetch = answerReadsWith(harness.fetch)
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
    uiState: createUiState(undefined),
  }
})

import { store, uiState } from '../../../../web/src/sdk/client.ts'
import { FamilyPopover } from '../../family-editor.solid.tsx'
import type { FamiliesView } from '../../refs.ts'

const withBackup: FamiliesView = {
  families: [
    {
      name: 'cheap',
      color: 'sky',
      builtin: false,
      model: 'faux/atlas',
      thinking: 'low',
      backup: 'faux/orion',
      backupOnRateLimit: true,
    },
  ],
  users: [],
  assign: {},
  from: 'project',
  errors: [],
}
const withoutBackup: FamiliesView = {
  ...withBackup,
  families: [{ name: 'cheap', color: 'sky', builtin: false, model: 'faux/atlas' }],
}
const catalog: ModelsResponse = {
  providers: [],
  models: ['atlas', 'orion'].map((id) => ({
    provider: 'faux',
    id,
    name: id,
    contextWindow: 1000,
    maxTokens: 100,
    available: true,
    reasoning: true,
    thinkingLevels: ['off', 'low', 'high'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  })),
}

beforeEach(async () => {
  harness.fetch.mockReset()
  const server = fakeSubscriptions(harness.sources)
  harness.fetch.mockImplementation(async (url, init) => {
    const path = url as string
    const subscription = server.handle(path, init)
    if (subscription) return subscription
    if (path === '/api/models') return Response.json(catalog)
    return Response.json({ result: null })
  })
  store.stop()
  store.start()
  harness.sources.at(-1)!.open()
  store.setUi({ dialogs: {} })
  uiState.receive({})
  await store.refreshModels()
})

const agent = createAgent()

async function act(label: string, action: string, ...args: unknown[]) {
  const entry = agent.snapshot().find((item) => !item.offPage && item.label === label)
  if (!entry)
    throw new Error(
      JSON.stringify(
        agent
          .snapshot()
          .filter((i) => !i.offPage)
          .map((i) => i.label),
      ),
    )
  const result = await agent.act({
    steps: [{ ref: entry.ref, action, args }],
  })
  await settle()
  flush()
  expect(result).toMatchObject({ ok: true })
}
const saved = () =>
  harness.fetch.mock.calls.flatMap(([url, init]) =>
    typeof url === 'string' && url.endsWith('/actions/saveFamilies')
      ? [
          {
            args: JSON.parse(init!.body as string).args,
            source: new Headers(init?.headers).get(SOURCE_HEADER),
          },
        ]
      : [],
  )

async function open(view: FamiliesView) {
  const page = renderSolid(() => (
    <FamilyPopover family={view.families[0]} view={view}>
      edit
    </FamilyPopover>
  ))
  await settle()
  await act('Edit cheap model family', 'setOpen', true)
  return page
}

it('saves the backup and the rate-limit opt-in, shown only once a backup is set', async () => {
  await open(withoutBackup)
  const optIn = 'Also use cheap family backup on rate limits'
  expect(agent.snapshot().some((item) => item.label === optIn)).toBe(false)
  await act('Choose model for cheap family backup', 'setOpen', true)
  await act('Search catalog for cheap family backup', 'run', 'faux/orion')
  await act(optIn, 'setChecked', true)
  await act('Save changes to cheap family', 'press')
  expect(saved().map((write) => write.args.families)).toEqual([
    {
      cheap: {
        model: 'faux/atlas',
        color: 'sky',
        backup: 'faux/orion',
        backupOnRateLimit: true,
      },
    },
  ])
})

it('keeps an existing backup when only the thinking level changes', async () => {
  const page = await open(withBackup)
  await act('Reasoning level for cheap family', 'press')
  page.ownerDocument
    .querySelector<HTMLElement>('[role="menuitemradio"][aria-label="Set cheap family to high"]')!
    .click()
  await settle()
  flush()
  await act('Save changes to cheap family', 'press')
  expect(saved().map((write) => write.args.families)).toEqual([
    {
      cheap: {
        model: 'faux/atlas',
        thinking: 'high',
        color: 'sky',
        backup: 'faux/orion',
        backupOnRateLimit: true,
      },
    },
  ])
})
