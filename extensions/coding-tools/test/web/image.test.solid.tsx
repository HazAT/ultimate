import { settle } from '@ui-sdk/core/testing'
import { createAgent } from '@ui-sdk/solid/agent'
import { flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { reads, store } from '../../../../web/src/sdk/client.ts'
import { Markdown } from '../../../../web/src/components/markdown/markdown.solid.tsx'
import { ProjectImage, ProjectImageLink } from '../../image.solid.tsx'

const SHOT = 'data:image/png;base64,iVBORw0KGgo='

const harness = vi.hoisted(() => ({
  stream: undefined as FakeSource | undefined,
  asked: [] as string[],
  installed: [] as unknown[],
}))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { answerReadsWith } = await import('../../../../test/web/fake-source.ts')
  const sources: FakeSource[] = []
  const server = fakeSubscriptions(sources)
  const pageFetch = answerReadsWith(async (path, init) => {
    if (path !== '/api/extensions/coding-tools/actions/project-image')
      return server.handle(path as string, init) ?? Response.json({ ok: true })
    const asked = (JSON.parse(init?.body as string) as { args: { path: string } }).args.path
    harness.asked.push(asked)
    return Response.json({ result: asked.startsWith('/Users/me/my-app/') ? SHOT : null })
  })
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
    registry: { getSnapshot: () => harness.installed, subscribe: () => () => {} },
  }
})

const agent = createAgent()

it('shows a Markdown image of a project file by its absolute path, zoomable, and leaves other images as written', async ({
  onTestFinished,
}) => {
  harness.installed = [
    {
      name: 'coding-tools',
      version: 1,
      extension: { image: ProjectImage, link: ProjectImageLink },
    },
  ]
  store.start()
  onTestFinished(() => store.stop())
  harness.stream!.open()
  const view = renderSolid(() => (
    <Markdown
      text={[
        '![Checkout](/Users/me/my-app/out/checkout%20page.png)',
        '![Elsewhere](/tmp/elsewhere.png)',
        '![Chart](https://example.com/chart.png)',
        'See [the cart](/Users/me/my-app/out/cart.png).',
      ].join('\n\n')}
    />
  ))
  await reads.settledInUse()
  flush()

  const sources = [...view.querySelectorAll('img')].map((image) => image.getAttribute('src'))
  expect(sources).toEqual([SHOT, '/tmp/elsewhere.png', 'https://example.com/chart.png', SHOT])
  expect(harness.asked.toSorted()).toEqual([
    '/Users/me/my-app/out/cart.png',
    '/Users/me/my-app/out/checkout page.png',
    '/tmp/elsewhere.png',
  ])

  const zoom = agent
    .snapshot()
    .find((entry) => !entry.offPage && entry.label?.startsWith('Zoom Checkout'))?.ref
  expect((await agent.act({ steps: [{ ref: zoom!, action: 'press' }] })).ok).toBe(true)
  flush()
  await settle()
  const viewer = document.querySelector<HTMLElement>('[role="dialog"][data-open]')
  expect(viewer?.querySelector('img')?.getAttribute('src')).toBe(SHOT)
})
