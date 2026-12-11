import type { ConversationId, EntryRecord, TaskId } from '@earendil-works/pi-durable'
import { createAgent } from '@ui-sdk/solid/agent'
import { settle } from '@ui-sdk/core/testing'
import { flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import { Transcript } from '@/app/transcript.solid.tsx'
import { registry, store, uiState } from '@/sdk/client.ts'
import type { UiWrite } from '@/sdk/ui-state.ts'
import { UI_REVISION } from '../../../../shared/protocol.ts'
import type { ConversationSummary, StreamedView } from '../../../../shared/protocol.ts'
import type { FakeSource, FakeSubscription } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import compactTranscript from '../../../compact-transcript/web.solid.tsx'
import type { NarrateRequest, NarrateResponse } from '../../../compact-transcript/refs.ts'
import { NarrateAction } from '../../../compact-transcript/refs.ts'
import { AgentMessages } from '../../messages.solid.tsx'
import subagents from '../../web.solid.tsx'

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
  view: undefined as
    | ((conversation?: number, view?: boolean) => FakeSubscription | undefined)
    | undefined,
}))

vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { FakeSource, fakeSubscriptions } = await import('../../../../test/web/fake-source.ts')
  const server = fakeSubscriptions(harness.sources)
  harness.view = (conversation, view) => server.of(conversation, view)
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

const agent = createAgent()
let rev = 0
const receiveUi = (values: Record<string, unknown>) =>
  uiState.receive({ [UI_REVISION]: ++rev, ...values })

function childView(id: number, opts?: { path?: string; partialText?: string }): StreamedView {
  const instruction = {
    id: id * 10 + 1,
    conversationId: id,
    kind: 'subagents.instruction',
    model: [{ role: 'user', content: `Inspect ${opts?.path ?? 'file.ts'}`, timestamp: 100 }],
    data: { sender: 10, kind: 'instruction', agent: 'worker', body: 'Inspect file' },
  } as unknown as EntryRecord
  const work = {
    id: id * 10 + 2,
    conversationId: id,
    kind: 'pi.assistant',
    model: [
      {
        role: 'assistant',
        timestamp: 110,
        stopReason: 'toolUse',
        content: [
          { type: 'thinking', thinking: 'Checking the source files carefully right now' },
          { type: 'text', text: 'Checking the requested file now.' },
          {
            type: 'toolCall',
            id: `call-${id}`,
            name: 'read',
            arguments: { path: opts?.path ?? 'src/index.ts' },
          },
        ],
      },
    ],
  } as unknown as EntryRecord
  const generation = opts?.partialText
    ? {
        message: {
          role: 'assistant',
          timestamp: 120,
          stopReason: 'stop',
          content: [{ type: 'text', text: opts.partialText }],
        },
      }
    : undefined
  return {
    conversation: { id: id as ConversationId },
    entries: [instruction, work],
    docs: {
      'pi.live': {
        run: { taskId: id, inputs: [instruction.id], turns: 1 },
        tools: generation ? [] : [{ callId: `call-${id}`, status: 'running', output: '' }],
        ...(generation ? { generation } : {}),
      },
    },
  }
}

async function mountParent(onTestFinished: (fn: () => void) => void) {
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }))
  harness.write.mockReset()
  harness.write.mockImplementation(async (change) => {
    const next = { ...uiState.snapshot() }
    for (const op of change.ops) next[op.key] = op.value as never
    receiveUi(next)
    return { ok: true, rev }
  })
  store.start()
  onTestFinished(() => store.stop())
  const source = harness.sources.at(-1)!
  source.open()
  await registry.setLoaders({
    'extensions/compact-transcript/web.solid.tsx': async () => ({ default: compactTranscript }),
    'extensions/subagents/web.solid.tsx': async () => ({ default: subagents }),
  })
  receiveUi({
    'ext.compact-transcript.enabled': true,
    'ext.compact-transcript.narrator': true,
    'ext.conversations.concluded': [],
  })
  store.show(10 as ConversationId)
  await settle()
  flush()
  harness.view!(10, true)!.send('view', {
    conversation: { id: 10 },
    entries: [],
    docs: { 'pi.live': {} },
  } as unknown as StreamedView)
  const page = renderSolid(() => (
    <>
      <AgentMessages />
      <Transcript />
    </>
  ))
  await settle()
  flush()
  return { source, page }
}

it('inlays active owned subagents oldest-first, ignores branches/idle/concluded, expands inline, opens with return, and unmounts on finish', async ({
  onTestFinished,
}) => {
  const { source, page } = await mountParent(onTestFinished)
  const conversations: ConversationSummary[] = [
    { id: 10 as ConversationId, title: 'Coordinator', label: 'coordinator', busy: false },
    {
      id: 15 as ConversationId,
      parentConversationId: 10 as ConversationId,
      title: 'Branch',
      label: 'coordinator',
      busy: true,
    },
    {
      id: 30 as ConversationId,
      parentConversationId: 10 as ConversationId,
      ownerTaskId: 3 as TaskId,
      label: 'designer',
      title: 'Polish card',
      busy: true,
    },
    {
      id: 20 as ConversationId,
      parentConversationId: 10 as ConversationId,
      ownerTaskId: 2 as TaskId,
      label: 'scout',
      title: 'Scan code',
      busy: true,
    },
    {
      id: 25 as ConversationId,
      parentConversationId: 10 as ConversationId,
      ownerTaskId: 4 as TaskId,
      label: 'worker',
      title: 'Done work',
      busy: false,
    },
    {
      id: 28 as ConversationId,
      parentConversationId: 10 as ConversationId,
      ownerTaskId: 5 as TaskId,
      label: 'worker',
      title: 'Concluded',
      busy: true,
    },
    {
      id: 40 as ConversationId,
      parentConversationId: 20 as ConversationId,
      ownerTaskId: 6 as TaskId,
      label: 'scout',
      title: 'Grandchild',
      busy: true,
    },
  ]
  receiveUi({
    'ext.compact-transcript.enabled': true,
    'ext.compact-transcript.narrator': false,
    'ext.conversations.concluded': [28],
  })
  source.send('conversations', conversations)
  await settle()
  flush()

  const cards = () => [...page.querySelectorAll<HTMLElement>('[data-running-subagent]')]
  expect(cards().map((el) => Number(el.dataset.runningSubagent))).toEqual([20, 30])
  expect(cards()[0].textContent).toContain('Starting…')
  expect(cards()[0].querySelector('[data-running-subagent]')).toBeNull()

  const sub20 = harness.view!(20, true)!
  const sub30 = harness.view!(30, true)!
  expect(sub20).toBeDefined()
  expect(sub30).toBeDefined()
  expect(harness.view!(15, true)).toBeUndefined()
  expect(harness.view!(25, true)).toBeUndefined()
  expect(harness.view!(28, true)).toBeUndefined()

  sub20.send('view', childView(20, { path: 'web/src/sdk/solid.ts' }))
  sub30.send(
    'view',
    childView(30, { path: 'extensions/subagents/running.solid.tsx', partialText: 'All done.' }),
  )
  flush()

  expect(cards()[0].textContent).toContain('Working')
  expect(cards()[0].textContent).toContain('1 read')
  expect(cards()[0].querySelector('[data-ui="transcript-steps"]')).toBeNull()
  expect(cards()[0].querySelector('[role="log"]')).toBeNull()
  expect(cards()[0].querySelector('[data-message-actions]')).toBeNull()

  expect(cards()[1].textContent).toContain('Worked')
  expect(cards()[1].textContent).toContain('Writing reply…')

  expect(await agent.act({ steps: [{ ref: 'Show work of #20', action: 'press' }] })).toMatchObject({
    ok: true,
  })
  flush()
  expect(cards()[0].querySelector('[data-ui="transcript-steps"]')?.textContent).toContain(
    'web/src/sdk/solid.ts',
  )
  expect(cards()[0].querySelector('[data-ui="transcript-steps"]')?.textContent).toContain(
    'Checking the requested file now.',
  )
  expect(cards()[0].querySelector('[data-message-actions]')).toBeNull()
  expect(cards()[1].querySelector('[data-ui="transcript-steps"]')).toBeNull()

  expect(await agent.act({ steps: [{ ref: 'Hide work of #20', action: 'press' }] })).toMatchObject({
    ok: true,
  })
  flush()
  expect(cards()[0].querySelector('[data-ui="transcript-steps"]')).toBeNull()

  expect(
    await agent.act({ steps: [{ ref: 'Open conversation #30', action: 'press' }] }),
  ).toMatchObject({ ok: true })
  await uiState.flush()
  flush()
  expect(uiState.get('shell.conversation')).toBe(30)
  expect(harness.write).toHaveBeenLastCalledWith(
    expect.objectContaining({
      ops: [expect.objectContaining({ key: 'shell.conversation', value: 30, who: 'agent' })],
    }),
    'agent',
    undefined,
  )
  store.show(30 as ConversationId)
  await settle()
  flush()
  expect(page.querySelector('[aria-label="Return to conversation #10"]')).not.toBeNull()

  store.show(10 as ConversationId)
  await settle()
  flush()
  harness.view!(10, true)!.send('view', {
    conversation: { id: 10 },
    entries: [],
    docs: { 'pi.live': {} },
  } as unknown as StreamedView)
  await settle()
  flush()
  expect(cards().map((el) => Number(el.dataset.runningSubagent))).toEqual([20, 30])

  page.querySelector<HTMLButtonElement>('[aria-label="Open conversation #20"]')?.click()
  await uiState.flush()
  flush()
  expect(uiState.get('shell.conversation')).toBe(20)
  expect(harness.write).toHaveBeenLastCalledWith(
    expect.objectContaining({
      ops: [expect.objectContaining({ key: 'shell.conversation', value: 20, who: 'person' })],
    }),
    'person',
    undefined,
  )

  harness.write.mockRejectedValueOnce(new Error('Write rejected'))
  page.querySelector<HTMLButtonElement>('[aria-label="Open conversation #30"]')?.click()
  await uiState.flush()
  flush()
  expect(uiState.get('shell.conversation')).toBe(20)

  const sub20Again = harness.view!(20, true)!
  source.send(
    'conversations',
    conversations.map((item) => (item.id === 20 ? { ...item, busy: false } : item)),
  )
  await settle()
  flush()
  expect(cards().map((el) => Number(el.dataset.runningSubagent))).toEqual([20, 30])

  source.send(
    'conversations',
    conversations.map((item) =>
      item.id === 20 || item.id === 40 ? { ...item, busy: false } : item,
    ),
  )
  await settle()
  flush()
  expect(cards().map((el) => Number(el.dataset.runningSubagent))).toEqual([30])
  expect(sub20Again.closed).toBe(true)
})

it('still renders condensed LiveWork when Compact transcript is disabled and honors the narrator toggle', async ({
  onTestFinished,
}) => {
  harness.action.mockReset()
  harness.action.mockResolvedValue({ ok: true, line: 'Inspecting the running inlay' })
  const { source, page } = await mountParent(onTestFinished)
  const conversations: ConversationSummary[] = [
    { id: 10 as ConversationId, title: 'Coordinator', label: 'coordinator', busy: false },
    {
      id: 21 as ConversationId,
      parentConversationId: 10 as ConversationId,
      ownerTaskId: 7 as TaskId,
      label: 'worker',
      title: 'Check inlay',
      busy: true,
    },
  ]
  source.send('conversations', conversations)
  await settle()
  flush()
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  onTestFinished(() => {
    vi.useRealTimers()
  })
  harness.view!(21, true)!.send(
    'view',
    childView(21, { path: 'extensions/subagents/running.solid.tsx' }),
  )
  flush()

  await vi.advanceTimersByTimeAsync(600)
  flush()
  expect(harness.action).toHaveBeenCalledTimes(1)
  expect(page.querySelector('[data-running-subagent="21"]')?.textContent).toContain(
    'Inspecting the running inlay',
  )

  receiveUi({
    'ext.compact-transcript.enabled': true,
    'ext.compact-transcript.narrator': false,
    'ext.conversations.concluded': [],
  })
  flush()
  expect(page.querySelector('[data-running-subagent="21"]')?.textContent).not.toContain(
    'Inspecting the running inlay',
  )

  receiveUi({
    'ext.compact-transcript.enabled': false,
    'ext.compact-transcript.narrator': true,
    'ext.conversations.concluded': [],
  })
  flush()
  const card = page.querySelector('[data-running-subagent="21"]')!
  expect(card.textContent).toContain('Working')
  expect(card.textContent).toContain('1 read')
  expect(card.textContent).not.toContain('Inspecting the running inlay')
})
