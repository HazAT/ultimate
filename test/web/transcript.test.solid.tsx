import type { ConversationId } from '@earendil-works/pi-durable'
import { flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import type { StreamedView } from '../../shared/protocol.ts'

import type { FakeSource, fakeSubscriptions } from './fake-source.ts'

const sources = vi.hoisted(() => [] as FakeSource[])
vi.mock('../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../web/src/sdk/store.ts')
  const { createRegistry } = await import('../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../web/src/sdk/ui-state.ts')
  const { FakeSource, fakeSubscriptions } = await import('./fake-source.ts')
  const server = fakeSubscriptions(sources)
  return {
    store: createStore({
      fetch: async (input, init) => server.handle(input as string, init) ?? Response.json({}),
      eventSource: (url) => {
        const source = new FakeSource(url)
        sources.push(source)
        return source
      },
    }),
    registry: createRegistry(),
    uiState: createUiState(undefined),
    api: {},
    reportWhen: () => {},
    server,
  }
})
vi.mock('../../web/src/sdk/resume.ts', () => ({
  covered: () => false,
  keepAcrossReload: () => () => {},
  takeFromLastPage: () => undefined,
}))
vi.stubGlobal('matchMedia', () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
}))

import { Transcript } from '../../web/src/app/transcript.solid.tsx'
import * as client from '../../web/src/sdk/client.ts'
import { ConversationScope, defineWebExtension, useTranscript } from '../../web/src/sdk/solid.ts'
import type { SolidEntryProps } from '../../web/src/sdk/solid.ts'
import { renderSolid } from './solid-dom-setup.ts'

const { registry, store, server } = client as typeof client & {
  server: ReturnType<typeof fakeSubscriptions>
}

const view = (id: number, text: string): StreamedView =>
  ({
    conversation: { id },
    entries: [
      {
        id: id * 10,
        conversationId: id,
        kind: 'pi.user',
        model: [{ role: 'user', content: text, timestamp: 0 }],
      },
      { id: id * 10 + 1, conversationId: id, kind: 'probe.note', data: { text: `note ${id}` } },
    ],
    docs: {},
  }) as unknown as StreamedView

function ProbeNote(props: SolidEntryProps) {
  const transcript = useTranscript()
  return (
    <aside data-probe-note>
      sees {transcript().length} rows of {props.entry.kind}
      {props.core}
    </aside>
  )
}

it('renders its scoped conversation with contributed entry renderers and a top slot', async ({
  onTestFinished,
}) => {
  await registry.setLoaders({
    'extensions/notes/web.solid.tsx': async () => ({
      default: {
        entries: { 'probe.note': ProbeNote, 'pi.user': () => <em data-user-note /> },
        slots: { 'transcript.top': [() => <b data-top-overlay>top</b>] },
      },
    }),
  })
  const spy = vi.spyOn(store, 'getState').mockReturnValue({
    ...store.getState(),
    view: view(1, 'shown'),
    viewsOf: { 7: view(7, 'scoped') },
  })
  onTestFinished(() => spy.mockRestore())
  const container = renderSolid(() => (
    <ConversationScope value={7 as ConversationId}>
      <Transcript />
    </ConversationScope>
  ))
  flush()
  const transcript = container.querySelector('[data-ui="transcript"]')!
  const note = transcript.querySelector('[data-probe-note]')
  expect(note?.textContent).toContain('sees 2 rows of probe.note')
  expect(note?.querySelector('[data-slot="collapsible"]')?.textContent).toContain('#71')
  expect(transcript.querySelector('[data-user-note]')).not.toBeNull()
  expect(transcript.textContent).not.toContain('shown')
  expect(transcript.querySelectorAll('[data-entry-id]')).toHaveLength(2)
  const top = transcript.querySelector('[data-top-overlay]')!
  expect(top.parentElement?.className).not.toContain('contents')
})

it('passes the full transcript entries array to compact workEntries predicates', async ({
  onTestFinished,
}) => {
  let seenByWork: readonly unknown[] | undefined
  let seenByRenderer: readonly unknown[] | undefined
  const inherited = {
    id: 50,
    conversationId: 1,
    kind: 'pi.user',
    model: [{ role: 'user', content: 'from parent', timestamp: 0 }],
  }
  const own = [
    { id: 70, conversationId: 7, kind: 'pi.reset' },
    { id: 71, conversationId: 7, kind: 'probe.start', data: {} },
  ]
  store.show(7 as never)
  store.start()
  onTestFinished(() => store.stop())
  const source = sources.at(-1)!
  source.open()
  await registry.setLoaders({
    'extensions/notes/web.solid.tsx': async () => ({
      default: defineWebExtension({
        entries: {
          'probe.start': () => {
            seenByRenderer = useTranscript()()
            return <span data-probe-start>start</span>
          },
        },
        compact: {
          when: () => true,
          workEntries: [
            (entry, entries) => {
              if (entry.kind === 'probe.start') seenByWork = entries
              return false
            },
          ],
        },
      }),
    }),
  })
  source.send('conversations', [{ id: 7 as ConversationId, busy: false }] as never)
  server.of(7)!.send('view', {
    conversation: { id: 7 },
    entries: [inherited, ...own],
    docs: {},
  } as unknown as StreamedView)
  const container = renderSolid(() => <Transcript />)
  flush()
  expect(container.querySelector('[data-probe-start]')).not.toBeNull()
  expect(seenByWork).toBe(seenByRenderer)
  expect(seenByWork).toHaveLength(3)
})
