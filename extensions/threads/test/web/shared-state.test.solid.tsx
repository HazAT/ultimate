import { settle } from '@ui-sdk/core/testing'
import { createSignal, flush, Show } from 'solid-js'
import { afterEach, expect, it, vi } from 'vitest'
import { parseConversationId, parseEntryId } from '../../../../lib/ids.shared.ts'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  server: undefined as ReturnType<typeof fakeSubscriptions> | undefined,
}))

vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { answerReadsWith } = await import('../../../../test/web/fake-source.ts')
  const fetch = answerReadsWith(
    async (input: RequestInfo | URL, init?: RequestInit) =>
      harness.server?.handle(input as string, init) ?? Response.json({ ok: true }),
  )
  const store = createStore({
    eventSource: (url) => {
      const stream = new FakeSource(url)
      harness.sources.push(stream)
      return stream
    },
    fetch,
  })
  const api = createApi(store, { fetch })
  return {
    store,
    api,
    reads: createReads(api, store),
    registry: createRegistry(),
    uiState: createUiState(async () => ({ ok: true, rev: 1 })),
  }
})

import { store } from '../../../../web/src/sdk/client.ts'
import { useUnderway } from '../../../messages/ui.solid.tsx'
import { useThreadsOf } from '../../state.solid.tsx'

harness.server = fakeSubscriptions(harness.sources)
const source = parseConversationId(2)
const at = parseEntryId(1)

function sendConversations(threads: number[], busy: boolean) {
  harness.sources.at(-1)!.send('conversations', [
    { id: source, busy, title: '@ultimate', label: 'agent' },
    ...threads.map((id) => ({
      id: parseConversationId(id),
      busy: false,
      title: `Thread ${id}`,
      label: 'thread',
      forkOf: { conversationId: source, at },
      branchOf: { conversationId: source, at },
    })),
  ])
}

function Row(props: { name: string }) {
  const threads = useThreadsOf(() => source)
  const underway = useUnderway()
  return (
    <p data-row={props.name}>
      {threads().length} {underway(source) ?? 'idle'}
    </p>
  )
}

afterEach(() => store.stop())

it('keeps thread and underway state live after the row that mounted first unmounts', async () => {
  store.start()
  harness.sources.at(-1)!.open()
  sendConversations([6], false)
  const [first, setFirst] = createSignal(true)
  const view = renderSolid(() => (
    <>
      <Show when={first()}>
        <Row name="first" />
      </Show>
      <Row name="second" />
    </>
  ))
  await settle()
  flush()
  const second = () => view.querySelector('[data-row="second"]')!.textContent
  expect(second()).toBe('1 idle')

  setFirst(false)
  flush()
  await settle()
  sendConversations([6, 7], true)
  await settle()
  flush()

  expect(view.querySelector('[data-row="first"]')).toBeNull()
  expect(second()).toBe('2 self')
})
