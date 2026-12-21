import type { ConversationId, EntryRecord } from '@earendil-works/pi-durable'
import { settle } from '@ui-sdk/core/testing'
import { createSignal, flush, For, Show } from 'solid-js'
import type { Accessor } from 'solid-js'
import { expect, it, vi } from 'vitest'
import {
  ConversationScope,
  runCommand,
  useCompact,
  useProvided,
  WorkNarrator,
  writingAs,
} from '@/sdk/solid'
import type { WorkNarratorInput } from '@/sdk/solid'
import { registry, store, uiState } from '@/sdk/client.ts'
import type { UiWrite } from '@/sdk/ui-state.ts'
import { Transcript } from '@/app/transcript.solid.tsx'
import { UI_REVISION } from '../../../../shared/protocol.ts'
import type { StreamedView } from '../../../../shared/protocol.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import type { FakeSource, FakeSubscription } from '../../../../test/web/fake-source.ts'
import { CompactAnswer } from '../../../messages/compact-answer.solid.tsx'
import messages from '../../../messages/web.solid.tsx'
import { Settings } from '../../../settings/surface.solid.tsx'
import { NarrateAction } from '../../refs.ts'
import type { NarrateRequest, NarrateResponse } from '../../refs.ts'
import compactTranscript from '../../web.solid.tsx'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  write: vi.fn<UiWrite>(),
  action:
    vi.fn<
      (
        ref: typeof NarrateAction,
        request: NarrateRequest,
        options: { conversationId: ConversationId; signal: AbortSignal },
      ) => Promise<NarrateResponse>
    >(),
  view: undefined as ((conversation?: number) => FakeSubscription | undefined) | undefined,
}))

vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { FakeSource, fakeSubscriptions } = await import('../../../../test/web/fake-source.ts')
  const server = fakeSubscriptions(harness.sources)
  harness.view = (conversation) => server.of(conversation)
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
    api: { action: harness.action },
    reportWhen: vi.fn<(kind: string, extension: string, error: unknown) => void>(),
  }
})

const enabledKey = 'ext.compact-transcript.enabled'
const narratorKey = 'ext.compact-transcript.narrator'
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
  store.show(1 as never)
  store.start()
  onTestFinished(() => store.stop())
  harness.sources.at(-1)!.open()
  await registry.setLoaders({
    'extensions/compact-transcript/web.solid.tsx': async () => ({ default: compactTranscript }),
    'extensions/messages/web.solid.tsx': async () => ({ default: { compact: messages.compact } }),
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
      <ConversationScope value={conversations[1].id}>
        <CompactAnswer
          entry={
            {
              id: 102,
              conversationId: conversations[1].id,
              kind: 'pi.assistant',
              model: [
                {
                  role: 'assistant',
                  timestamp: 100,
                  stopReason: 'toolUse',
                  content: [{ type: 'toolCall', id: 'script', name: 'codemode', arguments: {} }],
                },
              ],
            } as unknown as EntryRecord
          }
          core={<span data-script>Script tool</span>}
        />
      </ConversationScope>
    </>
  ))
  await settle()
  flush()
  harness.view!(1)!.send('doc', {
    kind: 'board',
    value: {
      next: 2,
      messages: [
        {
          id: 1,
          from: 2,
          to: 'user',
          call: 'script/1',
          text: 'Script message',
          at: 100,
          reply: false,
          state: 'sent',
        },
      ],
    },
  })
  flush()
  const control = () =>
    page.querySelector<HTMLButtonElement>('[role="switch"][aria-label="Compact transcript"]')!
  expect(control()?.getAttribute('aria-checked')).toBe('true')
  expect(page.querySelectorAll('[data-folded="yes"]')).toHaveLength(6)
  expect(page.querySelector('[data-lane] [data-ui="message-card"]')).toBeNull()
  expect(page.querySelectorAll('[data-plain]')).toHaveLength(6)
  expect(page.querySelector('[data-ui="message-card"]')?.textContent).toContain('Script message')
  expect(page.textContent).toContain('sent with codemode')

  const narrator = () =>
    page.querySelector<HTMLButtonElement>('[role="switch"][aria-label="Live work summary"]')!
  expect(narrator().getAttribute('aria-checked')).toBe('true')
  narrator().click()
  await uiState.flush()
  flush()
  expect(narrator().getAttribute('aria-checked')).toBe('false')
  expect(page.textContent).toContain('On · narrator off')
  expect(harness.write).toHaveBeenLastCalledWith(
    expect.objectContaining({
      ops: [expect.objectContaining({ key: narratorKey, value: false, who: 'person' })],
    }),
    'person',
    undefined,
  )

  control().click()
  await uiState.flush()
  flush()
  expect(control().getAttribute('aria-checked')).toBe('false')
  expect(narrator().disabled).toBe(true)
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
  store.show(1 as never)
  store.start()
  onTestFinished(() => store.stop())
  const source = harness.sources.at(-1)!
  source.open()
  await registry.setLoaders({
    'extensions/compact-transcript/web.solid.tsx': async () => ({ default: compactTranscript }),
  })
  source.send('conversations', conversations as never)
  const stream = harness.view!(1)!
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
  uiState.receive({ [UI_REVISION]: 1, [enabledKey]: true, [narratorKey]: true })
  const page = renderSolid(() => <Transcript />)
  const header = () => page.querySelector<HTMLButtonElement>('[aria-label="Show work after #21"]')
  const summary = () => page.querySelector<HTMLElement>('[data-ui="live-work-summary"]')!
  const lines = () => [...summary().querySelectorAll('p')].map((line) => line.textContent)
  const original = header()
  expect(original).not.toBeNull()
  expect(page.querySelector('[data-ui="live-work"]')?.textContent).toContain('Thinking')
  const reserved = summary()
  expect(lines()).toEqual(['Look for the file'])
  const firstLine = reserved.querySelector('p')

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

  stream.send('ops', [
    [
      's',
      ['docs', 'pi.live', 'generation'],
      { message: { ...think, content: [{ type: 'thinking', thinking: '' }] } },
    ],
  ])
  flush()
  expect(header()).toBe(original)
  expect(header()?.textContent).toContain('Working')
  expect(page.querySelector('[data-ui="live-work"]')).not.toBeNull()
  expect(page.textContent).not.toContain('thinking…')
  for (const text of ['The file', 'The file has password=sample-secret']) {
    stream.send('ops', [
      [
        's',
        ['docs', 'pi.live', 'generation'],
        { message: { ...think, content: [{ type: 'thinking', thinking: text }] } },
      ],
    ])
    flush()
  }
  expect(lines()).toEqual(['Look for the file', 'The file has [redacted]'])
  expect(reserved.querySelector('p')).toBe(firstLine)
  stream.send('ops', [
    [
      's',
      ['docs', 'pi.live', 'generation'],
      { message: { ...think, content: [{ type: 'thinking', thinking: '', redacted: true }] } },
    ],
  ])
  flush()
  expect(summary()).toBe(reserved)
  expect(reserved.textContent).toBe('')
  expect(header()?.className).toContain('after:inset-0')
  header()!.click()
  flush()
  expect(page.querySelector('[aria-label="Hide work after #21"]')).not.toBeNull()
  page.querySelector<HTMLButtonElement>('[aria-label="Hide work after #21"]')!.click()
  flush()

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
      [
        { id: 23, conversationId: 1, kind: 'prompt.build', data: {} },
        { id: 24, conversationId: 1, kind: 'pi.assistant', model: [answer] },
      ],
    ],
    ['s', ['docs', 'pi.live'], {}],
  ])
  flush()
  expect(header()).toBe(original)
  expect(original?.closest('[data-run-last]')?.getAttribute('data-run-last')).toBe('23')
  expect(original?.textContent).toContain('Worked')
  expect(original?.textContent).toContain('1 read')
  expect(page.querySelector('[data-between]')).toBeNull()
  expect(page.querySelectorAll('[data-ui="transcript-meta"]')).toHaveLength(1)
  expect(page.querySelector('[data-ui="transcript-steps"] [data-entry-id="23"]')).toBeNull()
  original!.click()
  flush()
  expect(page.querySelector('[data-ui="transcript-steps"] [data-entry-id="23"]')).not.toBeNull()
  page.querySelector<HTMLButtonElement>('[aria-label="Collapse work after #21"]')!.click()
  flush()
  expect(header()).toBe(original)
  expect(page.querySelector('[aria-label="Collapse work after #21"]')).toBeNull()
})

function Narration(props: { input: Accessor<WorkNarratorInput> }) {
  const narrative = useProvided(WorkNarrator, () => props.input())
  return (
    <>
      <span data-narration>{narrative()?.line}</span>
      <span data-summary>
        {narrative()
          ?.summary?.map(({ text }) => text)
          .join('\n')}
      </span>
    </>
  )
}

async function narratorHarness(runKey: string, onFinished: (cleanup: () => void) => void) {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  onFinished(() => vi.useRealTimers())
  harness.action.mockReset()
  await registry.setLoaders({
    'extensions/compact-transcript/web.solid.tsx': async () => ({ default: compactTranscript }),
  })
  uiState.receive({ [UI_REVISION]: 1, [enabledKey]: true, [narratorKey]: true })
  const [shown, show] = createSignal(true)
  const [input, setInput] = createSignal<WorkNarratorInput>({
    conversationId: 10 as ConversationId,
    working: false,
    runKey,
    phase: 'Reading',
    steps: [],
    thoughts: [],
    prompt: 'Read the file with Bearer sample-password',
  })
  const page = renderSolid(() => (
    <Show when={shown()}>
      <Narration input={input} />
    </Show>
  ))
  const update = (patch: Partial<WorkNarratorInput>) => {
    setInput((value) => ({ ...value, ...patch }))
    flush()
  }
  const advance = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms)
    flush()
  }
  const result = () => page.querySelector('[data-narration]')?.textContent
  const summary = () => page.querySelector('[data-summary]')?.textContent
  return { advance, result, summary, show, update }
}

const readStep = {
  kind: 'tool',
  name: 'read',
  status: 'running',
  summary: 'password=sample-secret',
} as const
const liveLine = 'Reading the file'
const thought = (text: string) => [{ id: 0, text }]

it('narrates meaningful live work only, sends a scrubbed digest, and keeps the settled line across remounts', async ({
  onTestFinished,
}) => {
  const { advance, result, show, update } = await narratorHarness('work-after:71', onTestFinished)
  harness.action.mockResolvedValue({ ok: true, line: liveLine })
  await advance(1000)
  expect(harness.action).not.toHaveBeenCalled()
  update({ working: true, thoughts: thought('Brief thought') })
  await advance(1000)
  expect(harness.action).not.toHaveBeenCalled()
  update({ steps: [readStep] })
  await advance(599)
  expect(harness.action).not.toHaveBeenCalled()
  await advance(1)
  expect(harness.action).toHaveBeenCalledExactlyOnceWith(
    NarrateAction,
    expect.objectContaining({
      prompt: 'Read the file with [redacted]',
      steps: [expect.objectContaining({ summary: '[redacted]' })],
    }),
    expect.objectContaining({ conversationId: 10, signal: expect.any(AbortSignal) }),
  )
  expect(result()).toBe(liveLine)
  update({ thoughts: thought('More tokens in the same bucket') })
  await advance(3000)
  expect(harness.action).toHaveBeenCalledTimes(1)
  update({ thoughts: [], steps: [{ ...readStep, status: 'done' }] })
  await advance(1499)
  expect(harness.action).toHaveBeenCalledTimes(1)
  await advance(1)
  expect(harness.action).toHaveBeenCalledTimes(2)
  update({ working: false })
  show(false)
  flush()
  show(true)
  flush()
  await advance(5000)
  expect(result()).toBe(liveLine)
  expect(harness.action).toHaveBeenCalledTimes(2)
})

it('aborts in-flight work on settle, run change, disable and unmount', async ({
  onTestFinished,
}) => {
  const { advance, result, show, update } = await narratorHarness('work-after:72', onTestFinished)
  const replies: Array<ReturnType<typeof Promise.withResolvers<NarrateResponse>>> = []
  harness.action.mockImplementation(() => {
    const reply = Promise.withResolvers<NarrateResponse>()
    replies.push(reply)
    return reply.promise
  })
  const lastSignal = () => harness.action.mock.lastCall![2].signal
  update({ working: true, steps: [readStep] })
  await advance(600)
  const beforeSettle = lastSignal()
  update({ working: false })
  expect(beforeSettle.aborted).toBe(true)
  replies[0].resolve({ ok: true, line: 'Ignoring a late reply' })
  await advance(0)
  expect(result()).toBe('')
  update({ working: true })
  await advance(600)
  const beforeRunChange = lastSignal()
  update({ runKey: 'work-after:73' })
  expect(beforeRunChange.aborted).toBe(true)
  await advance(600)
  const beforeDisable = lastSignal()
  uiState.receive({ [UI_REVISION]: 1, [narratorKey]: false })
  flush()
  expect(beforeDisable.aborted).toBe(true)
  await advance(5000)
  expect(harness.action).toHaveBeenCalledTimes(3)
  uiState.receive({ [UI_REVISION]: 1, [narratorKey]: true })
  flush()
  await advance(600)
  const beforeUnmount = lastSignal()
  show(false)
  flush()
  expect(beforeUnmount.aborted).toBe(true)
  expect(harness.action).toHaveBeenCalledTimes(4)
})

it('stops asking after no-model until the next run', async ({ onTestFinished }) => {
  const { advance, result, update } = await narratorHarness('work-after:74', onTestFinished)
  harness.action.mockResolvedValueOnce({ ok: false, reason: 'no-model' })
  harness.action.mockResolvedValue({ ok: true, line: liveLine })
  update({ working: true, steps: [readStep] })
  await advance(600)
  expect(harness.action).toHaveBeenCalledTimes(1)
  update({ steps: [{ ...readStep, status: 'done' }] })
  await advance(5000)
  expect(harness.action).toHaveBeenCalledTimes(1)
  update({ runKey: 'work-after:75' })
  await advance(600)
  expect(harness.action).toHaveBeenCalledTimes(2)
  expect(result()).toBe(liveLine)
})

it('asks once behind a thinking summary, and narrates again when the summary is gone', async ({
  onTestFinished,
}) => {
  const { advance, result, summary, update } = await narratorHarness(
    'work-after:76',
    onTestFinished,
  )
  harness.action.mockResolvedValue({ ok: true, line: liveLine })
  update({
    working: true,
    steps: [readStep],
    thoughts: [
      { id: 0, text: '**token**: older-secret' },
      { id: 1, text: '**Checking the config**\n\n\nReading `app.ts`\n**password**: hunter2' },
    ],
  })
  expect(summary()).toBe('[redacted]\nChecking the config\nReading app.ts\n[redacted]')
  await advance(600)
  expect(harness.action).toHaveBeenCalledTimes(1)
  update({
    steps: [{ ...readStep, status: 'done' }],
    thoughts: thought('A new thought. '.repeat(30)),
  })
  await advance(60_000)
  expect(harness.action).toHaveBeenCalledTimes(1)
  update({ thoughts: [] })
  expect(summary()).toBe('')
  await advance(0)
  expect(harness.action).toHaveBeenCalledTimes(2)
  update({ thoughts: thought('Shown until it is switched off') })
  expect(summary()).toBe('Shown until it is switched off')
  uiState.receive({ [UI_REVISION]: 1, [narratorKey]: false })
  flush()
  expect(summary()).toBe('')
  uiState.receive({ [UI_REVISION]: 1, [narratorKey]: true })
  update({ working: false, thoughts: thought('Settled thought') })
  expect(summary()).toBe('')
  expect(result()).toBe(liveLine)
})
