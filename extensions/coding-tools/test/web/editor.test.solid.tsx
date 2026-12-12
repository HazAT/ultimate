import { flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { reads, store } from '../../../../web/src/sdk/client.ts'
import { Edit } from '../../files.solid.tsx'

const harness = vi.hoisted(() => ({ stream: undefined as FakeSource | undefined }))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { answerReadsWith } = await import('../../../../test/web/fake-source.ts')
  const sources: FakeSource[] = []
  const server = fakeSubscriptions(sources)
  const pageFetch = answerReadsWith(async (path, init) =>
    path === '/api/extensions/coding-tools/actions/editor-url'
      ? Response.json({ result: 'zed://file{path}:{line}:{column}' })
      : (server.handle(path as string, init) ?? Response.json({ ok: true })),
  )
  const clientStore = createStore({
    eventSource: (url) => {
      harness.stream = new FakeSource(url)
      sources.push(harness.stream)
      return harness.stream
    },
    fetch: pageFetch,
  })
  const api = createApi(clientStore, { fetch: pageFetch })
  return {
    store: clientStore,
    api,
    reads: createReads(api, clientStore),
    uiState: createUiState(api.updateUi),
  }
})

it("links an edit row's file to the editor URL at its first changed line", async ({
  onTestFinished,
}) => {
  store.start()
  onTestFinished(() => store.stop())
  harness.stream!.open()
  const row = renderSolid(() => (
    <Edit
      call={{
        id: 'c1',
        name: 'edit',
        args: { path: '/repo/my app/main.ts' },
        status: 'done',
        output: '',
        images: [],
        diagnostics: [],
        details: { patch: '@@ -40,3 +40,3 @@\n a\n-b\n+c\n d\n' },
      }}
      core={null}
    />
  ))
  await reads.settledInUse()
  flush()
  expect(
    row
      .querySelector('a[aria-label="Open /repo/my app/main.ts in the editor"]')
      ?.getAttribute('href'),
  ).toBe('zed://file/repo/my%20app/main.ts:41:1')
})
