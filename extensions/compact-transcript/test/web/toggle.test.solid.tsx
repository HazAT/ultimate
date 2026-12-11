import type { ConversationId, EntryRecord } from '@earendil-works/pi-durable'
import { settle } from '@ui-sdk/core/testing'
import { flush, For } from 'solid-js'
import { expect, it, vi } from 'vitest'
import { ConversationScope, runCommand, useCompact, writingAs } from '@/sdk/solid'
import { registry, store, uiState } from '@/sdk/client.ts'
import type { UiWrite } from '@/sdk/ui-state.ts'
import { Transcript } from '@/app/transcript.solid.tsx'
import type { StreamedView } from '../../../../shared/protocol.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import type { FakeSource, FakeSubscription } from '../../../../test/web/fake-source.ts'
import { CompactAnswer } from '../../../messages/compact-answer.solid.tsx'
import { Settings } from '../../../settings/surface.solid.tsx'
import compactTranscript from '../../web.solid.tsx'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  write: vi.fn<UiWrite>(),
  view: undefined as (() => FakeSubscription | undefined) | undefined,
}))

vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { FakeSource, fakeSubscriptions } = await import('../../../../test/web/fake-source.ts')
  const server = fakeSubscriptions(harness.sources)
  harness.view = () => server.of()
  const page = createStore({
    fetch: async (path, init) => server.handle(path as string, init) ?? Response.json({ ok: true }),
    eventSource: (url) => {
      const source = new FakeSource(url)
      harness.sources.push(source)
      return source
    },
  })
  return {
    store: page,
    registry: createRegistry(),
    uiState: createUiState(harness.write),
    api: {},
    reportWhen: vi.fn<(kind: string, extension: string, error: unknown) => void>(),
  }
})

const enabledKey = 'ext.compact-transcript.enabled'
const conversations = ['ultimate', 'thread', 'branch', 'coordinator', 'worker', 'scout'].map(
  (label, i) => ({ id: (i + 1) as ConversationId, label, title: label }),
)

function Answer(props: { id: ConversationId; label: string }) {
  const compact = useCompact()
  return (
    <div data-lane={props.label} data-folded={compact() ? 'yes' : 'no'}>
      <CompactAnswer
        entry={
          {
            id: 100 + props.id,
            conversationId: props.id,
            kind: 'pi.assistant',
            model: [
              {
                role: 'assistant',
                timestamp: 100,
                stopReason: 'stop',
                content: [{ type: 'text', text: 'Finished' }],
              },
            ],
          } as unknown as EntryRecord
        }
        core={<span data-plain>Finished</span>}
      />
    </div>
  )
}

it('folds every conversation by default and follows attributed Settings and palette writes, including rejection', async ({
  onTestFinished,
}) => {
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }))
  harness.write.mockResolvedValue({ ok: true, rev: 1 })
  store.start()
  onTestFinished(() => store.stop())
  harness.sources.at(-1)!.open()
  await registry.setLoaders({
    'extensions/compact-transcript/web.solid.tsx': async () => ({ default: compactTranscript }),
    'extensions/root-fold/web.solid.tsx': async () => ({
      default: {
        compact: {
          when: (conversation: { id: ConversationId }) => conversation.id === 1,
          thread: () => 'hidden',
        },
      },
    }),
  })
  harness.sources.at(-1)!.send('conversations', conversations as never)
  uiState.receive({ 'ext.settings.open': ['compact-transcript'] })
  const page = renderSolid(() => (
    <>
      <Settings />
      <For each={conversations}>
        {({ id, label }) => (
          <ConversationScope value={id}>
            <Answer id={id} label={label} />
          </ConversationScope>
        )}
      </For>
    </>
  ))
  await settle()
  flush()
  const control = () =>
    page.querySelector<HTMLButtonElement>('[role="switch"][aria-label="Compact transcript"]')!
  expect(control()?.getAttribute('aria-checked')).toBe('true')
  expect(page.querySelectorAll('[data-folded="yes"]')).toHaveLength(6)
  expect(page.querySelector('[data-lane="ultimate"] [data-ui="message-card"]')).not.toBeNull()
  expect(page.querySelectorAll('[data-plain]')).toHaveLength(5)

  control().click()
  await uiState.flush()
  flush()
  expect(control().getAttribute('aria-checked')).toBe('false')
  expect(page.querySelectorAll('[data-folded="no"]')).toHaveLength(6)
  expect(page.querySelectorAll('[data-plain]')).toHaveLength(6)
  expect(harness.write).toHaveBeenLastCalledWith(
    expect.objectContaining({
      ops: [expect.objectContaining({ key: enabledKey, value: false, who: 'person' })],
    }),
    'person',
    undefined,
  )

  writingAs('agent', () => runCommand('compact-transcript.toggle'))
  await settle()
  await uiState.flush()
  flush()
  expect(control().getAttribute('aria-checked')).toBe('true')
  expect(page.querySelectorAll('[data-folded="yes"]')).toHaveLength(6)
  expect(harness.write).toHaveBeenLastCalledWith(
    expect.objectContaining({
      ops: [expect.objectContaining({ key: enabledKey, value: true, who: 'agent' })],
    }),
    'agent',
    undefined,
  )

  harness.write.mockRejectedValueOnce(new Error('Write rejected'))
  control().click()
  flush()
  expect(control().getAttribute('aria-checked')).toBe('false')
  await uiState.flush()
  flush()
  expect(control().getAttribute('aria-checked')).toBe('true')
  expect(page.querySelectorAll('[data-folded="yes"]')).toHaveLength(6)
})

it('retains the live work row from streaming thought through commit and the final reply', async ({
  onTestFinished,
}) => {
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }))
  store.start()
  onTestFinished(() => store.stop())
  const source = harness.sources.at(-1)!
  source.open()
  await registry.setLoaders({
    'extensions/compact-transcript/web.solid.tsx': async () => ({ default: compactTranscript }),
    'extensions/root-fold/web.solid.tsx': async () => ({
      default: {
        compact: { when: () => true, thread: () => true },
      },
    }),
  })
  source.send('conversations', conversations as never)
  const stream = harness.view!()!
  const input = {
    id: 21,
    conversationId: 1,
    kind: 'pi.user',
    model: [{ role: 'user', content: 'Inspect the file', timestamp: 100 }],
  }
  const run = { taskId: 2, inputs: [21], turns: 0 }
  const think = {
    role: 'assistant',
    timestamp: 110,
    content: [{ type: 'thinking', thinking: 'Look for the file' }],
    stopReason: 'toolUse',
  }
  stream.send('view', {
    conversation: { id: 1 },
    entries: [input],
    docs: {
      'pi.live': { run, generation: { message: think } },
    },
  } as unknown as StreamedView)
  const page = renderSolid(() => <Transcript />)
  const header = () => page.querySelector<HTMLButtonElement>('[aria-label="Show work after #21"]')
  const original = header()
  expect(original).not.toBeNull()
  expect(page.querySelector('[data-ui="live-work"]')?.textContent).toContain('Thinking')

  const work = {
    ...think,
    content: [
      ...think.content,
      { type: 'toolCall', id: 'rough-read', name: 'read', arguments: { path: 'file.ts' } },
    ],
  }
  stream.send('ops', [
    ['p', ['entries'], 1, 0, [{ id: 22, conversationId: 1, kind: 'pi.assistant', model: [work] }]],
    ['d', ['docs', 'pi.live', 'generation']],
  ])
  flush()
  expect(header()).toBe(original)
  expect(header()?.textContent).toContain('1 read')
  expect(page.querySelector('[data-ui="live-work"]')?.textContent).toContain('Reading')
  expect(page.textContent).not.toContain('working…')

  const answer = {
    role: 'assistant',
    timestamp: 130,
    content: [{ type: 'text', text: 'Final answer outside the fold' }],
    stopReason: 'stop',
  }
  stream.send('ops', [['s', ['docs', 'pi.live', 'generation'], { message: answer }]])
  flush()
  expect(header()).toBe(original)
  expect(page.textContent).toContain('Final answer outside the fold')
  expect(page.querySelector('[data-ui="live-work"]')).toBeNull()
  stream.send('ops', [
    [
      'p',
      ['entries'],
      2,
      0,
      [{ id: 23, conversationId: 1, kind: 'pi.assistant', model: [answer] }],
    ],
    ['s', ['docs', 'pi.live'], {}],
  ])
  flush()
  expect(header()).toBe(original)
  expect(original?.closest('[data-run-last]')?.getAttribute('data-run-last')).toBe('22')
  expect(original?.textContent).toContain('Worked')
})
