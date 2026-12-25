import { settle } from '@ui-sdk/core/testing'
import { flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import { ROOT } from '@/sdk/solid'
import { parseConversationId } from '../../../../lib/ids.shared.ts'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { actions, regionOpen, shellKeys } from '../../../../web/src/sdk/actions.ts'
import { store, uiState } from '../../../../web/src/sdk/client.ts'
import { LandOnUltimate } from '../../land-on-ultimate.solid.tsx'
import { StandingDoc } from '../../refs.ts'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  answer: undefined as ((response: Response) => void) | undefined,
}))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const fetch: typeof globalThis.fetch = async (input, init) =>
    server.handle(input as string, init) ??
    new Promise<Response>((resolve) => (harness.answer = resolve))
  const clientStore = createStore({
    eventSource: (url) => {
      const stream = new FakeSource(url)
      harness.sources.push(stream)
      return stream
    },
    fetch,
  })
  const api = createApi(clientStore, { fetch })
  return {
    store: clientStore,
    api,
    reads: createReads(api, clientStore),
    registry: createRegistry(),
    replaceNextSelection: () => {},
    uiState: createUiState(undefined),
  }
})

const server = fakeSubscriptions(harness.sources)
const ultimate = parseConversationId(2)

it('lands on a new @ultimate once, so a sidebar opened on a phone meanwhile stays open', async ({
  onTestFinished,
}) => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {} }))
  onTestFinished(() => {
    store.stop()
    vi.unstubAllGlobals()
  })
  store.start()
  const stream = harness.sources.at(-1)!
  stream.open()
  stream.send('ui', { value: {} })
  renderSolid(() => <LandOnUltimate />)
  await settle()
  server.of(ROOT)!.send('doc', { kind: StandingDoc.kind, value: null })
  flush()
  await vi.waitFor(() => expect(harness.answer).toBeDefined())
  expect(uiState.get(shellKeys.conversation)).toBeUndefined()

  server.of(ROOT)!.send('doc', { kind: StandingDoc.kind, value: { ultimate } })
  flush()
  expect(uiState.get(shellKeys.conversation)).toBe(ultimate)

  actions.toggleSidebar()
  expect(regionOpen('sidebar')).toBe(true)
  harness.answer!(Response.json({ result: ultimate }))
  await settle()
  flush()
  expect(regionOpen('sidebar')).toBe(true)
})
