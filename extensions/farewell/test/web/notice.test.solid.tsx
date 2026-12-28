import { settle } from '@ui-sdk/core/testing'
import { flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import { SOURCE_HEADER } from '../../../../shared/protocol.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { api } from '../../../../web/src/sdk/solid.ts'
import { Farewell } from '../../notice.solid.tsx'
import { DismissAction } from '../../refs.ts'

const harness = vi.hoisted(() => ({
  calls: [] as { path: string; source: string | null }[],
}))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { FakeSource, fakeSubscriptions } = await import('../../../../test/web/fake-source.ts')
  const subscriptions = fakeSubscriptions([])
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = input as string
    if (!path.startsWith('/api/extensions/'))
      return subscriptions.handle(path, init) ?? Response.json({ ok: true })
    harness.calls.push({ path, source: new Headers(init?.headers).get(SOURCE_HEADER) })
    return Response.json({ result: false })
  }
  const store = createStore({ eventSource: (url) => new FakeSource(url), fetch })
  const client = createApi(store, { fetch })
  return { store, api: client, registry: createRegistry(), uiState: createUiState(client.updateUi) }
})

it('dismisses as the person who pressed Keep using this app', async () => {
  const container = renderSolid(() => (
    <Farewell project="my-app" onDismiss={() => api.action(DismissAction)} />
  ))
  ;[...container.querySelectorAll('button')]
    .find((button) => button.textContent === 'Keep using this app')!
    .click()
  await settle()
  flush()
  expect(harness.calls).toEqual([
    { path: '/api/extensions/farewell/actions/dismiss', source: 'person' },
  ])
})
