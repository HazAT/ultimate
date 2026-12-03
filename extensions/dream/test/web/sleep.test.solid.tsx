import { settle } from '@ui-sdk/core/testing'
import { createAgent } from '@ui-sdk/solid/agent'
import { flush } from 'solid-js'
import { beforeEach, expect, it, vi } from 'vitest'
import { expectDistinctAgentNames } from '../../../../test/web/agent-names.ts'
import { answerReadsWith, FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { NextChapter, STALE_PREPARED_MS } from '../../sleep.solid.tsx'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  server: undefined as ReturnType<typeof fakeSubscriptions> | undefined,
  landings: [] as { entry: number; type: 'landed'; sha: string; commits: number; at: number }[],
}))

vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const subscriptions = (harness.server = fakeSubscriptions(harness.sources))
  const fetch = answerReadsWith(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = input as string
    if (path === '/api/extensions/dream/actions/chapters')
      return Response.json({
        result: {
          active: 'first',
          number: 1,
          newest: 'first',
          chapters: [{ name: 'first', number: 1 }],
        },
      })
    if (path === '/api/extensions/lineage/actions/recent')
      return Response.json({ result: harness.landings })
    return subscriptions.handle(path, init) ?? Response.json({ ok: true })
  })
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
    uiState: createUiState(undefined),
  }
})

import { store } from '../../../../web/src/sdk/client.ts'

const agent = createAgent()

beforeEach(async ({ onTestFinished }) => {
  harness.sources.length = 0
  harness.landings = []
  store.start()
  onTestFinished(() => store.stop())
  harness.sources[0].open()
  await settle()
})

it('shows relative age without a stale banner when fresh, and warns when >12h old or newer root landings arrived', async () => {
  const now = Date.now()
  const freshContainer = renderSolid(() => (
    <NextChapter
      name="prepared card #1"
      prepared={{
        chapter: 'fresh-start',
        learned: ['One', 'Two', 'Three'],
        handoff: 'Carry on.',
        at: now - 5 * 60_000,
      }}
    />
  ))
  harness.server!.of(1)?.send('doc', { kind: 'lineage.roots', value: { roots: [1] } })
  await settle()
  flush()
  await expectDistinctAgentNames(agent)
  expect(freshContainer.querySelector('[data-dream-prepared-age]')?.textContent).toContain('5m ago')
  expect(freshContainer.querySelector('[data-dream-stale]')).toBeNull()

  const agedContainer = renderSolid(() => (
    <NextChapter
      name="prepared card #2"
      prepared={{
        chapter: 'aged-start',
        learned: ['One', 'Two', 'Three'],
        handoff: 'Carry on.',
        at: now - (STALE_PREPARED_MS + 2 * 60 * 60_000),
      }}
    />
  ))
  await settle()
  flush()
  expect(agedContainer.querySelector('[data-dream-stale]')?.textContent).toContain(
    'Prepared 14h ago',
  )

  harness.landings = [{ entry: 99, type: 'landed', sha: 'abc1234', commits: 1, at: now - 60_000 }]
  harness.server!.of(1)?.send('doc', { kind: 'lineage.tally', value: { tokens: 120 } })
  const landedContainer = renderSolid(() => (
    <NextChapter
      name="prepared card #3"
      prepared={{
        chapter: 'landed-since',
        learned: ['One', 'Two', 'Three'],
        handoff: 'Carry on.',
        at: now - 20 * 60_000,
      }}
    />
  ))
  await settle()
  flush()
  expect(landedContainer.querySelector('[data-dream-stale]')?.textContent).toContain(
    '1 landing arrived since this handover was prepared',
  )
})
