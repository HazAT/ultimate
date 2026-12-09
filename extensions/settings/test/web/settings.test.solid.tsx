import { settle } from '@ui-sdk/core/testing'
import { createAgent } from '@ui-sdk/solid/agent'
import { flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import { SOURCE_HEADER } from '../../../../shared/protocol.ts'
import type { UiUpdateRequest } from '../../../../shared/protocol.ts'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'

const harness = vi.hoisted(() => ({
  writes: [] as { key: string; value: unknown; source: string | null }[],
  sources: [] as FakeSource[],
}))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { answerReadsWith } = await import('../../../../test/web/fake-source.ts')
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = input as string
    if (path === '/api/ui') {
      const { ops } = JSON.parse(init!.body as string) as UiUpdateRequest
      for (const { key, value } of ops)
        harness.writes.push({ key, value, source: new Headers(init?.headers).get(SOURCE_HEADER) })
      return Response.json({ ok: true, rev: harness.writes.length })
    }
    return server.handle(path, init) ?? Response.json({ result: undefined })
  }
  const server = fakeSubscriptions(harness.sources)
  const pageFetch = answerReadsWith(fetch)
  const store = createStore({
    fetch: pageFetch,
    eventSource: (url) => {
      const source = new FakeSource(url)
      harness.sources.push(source)
      return source
    },
  })
  const api = createApi(store, { fetch: pageFetch })
  return {
    api,
    store,
    reads: createReads(api, store),
    registry: createRegistry(),
    uiState: createUiState(api.updateUi),
  }
})

import { registry, store, uiState } from '../../../../web/src/sdk/client.ts'
import { ExtensionName, writingAs } from '../../../../web/src/sdk/solid.ts'
import { OPEN_KEY, Settings } from '../../surface.solid.tsx'
import { openSettings, settingsSection } from '../../ui.solid.tsx'

const agent = createAgent()
const section = (id: string, title: string, order: number) =>
  settingsSection({
    id,
    title,
    order,
    summary: () => <>{id} summary</>,
    body: () => <p data-body={id}>{id} body</p>,
  })

it('opens the section a command asks for, as the one who ran it, while the rest show their summaries', async ({
  onTestFinished,
}) => {
  store.start()
  onTestFinished(() => store.stop())
  harness.sources.at(-1)!.open()
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {} }))
  await registry.setLoaders({
    'extensions/one/web.solid.tsx': async () => ({
      default: { provides: [section('secrets', 'Secrets', 40)] },
    }),
    'extensions/two/web.solid.tsx': async () => ({
      default: { provides: [section('agents', 'Agents', 20)] },
    }),
  })
  const page = renderSolid(() => (
    <ExtensionName value="settings">
      <Settings />
    </ExtensionName>
  ))
  await settle()
  flush()
  const triggers = [...page.querySelectorAll('[data-slot="accordion-trigger"]')]
  expect(triggers.map((trigger) => trigger.textContent)).toEqual([
    'Agentsagents summary',
    'Secretssecrets summary',
  ])
  expect(page.querySelector('[data-body]')).toBeNull()

  writingAs('agent', () => openSettings('secrets'))
  await uiState.flush()
  await settle()
  flush()
  expect(page.querySelector('[data-body="secrets"]')).not.toBeNull()
  expect(page.querySelector('[data-body="agents"]')).toBeNull()
  expect(page.textContent).toContain('agents summary')
  expect(harness.writes).toEqual([
    { key: 'shell.surface', source: 'agent', value: 'settings' },
    { key: OPEN_KEY, source: 'agent', value: ['secrets'] },
  ])

  const accordion = agent.snapshot().find((entry) => entry.label === 'Settings sections')
  expect(
    await agent.act({ steps: [{ ref: accordion!.ref, action: 'toggle', args: ['agents'] }] }),
  ).toMatchObject({ ok: true })
  await uiState.flush()
  flush()
  expect(page.querySelector('[data-body="agents"]')).not.toBeNull()
  expect(harness.writes.at(-1)).toEqual({
    key: OPEN_KEY,
    source: 'agent',
    value: ['secrets', 'agents'],
  })
})
