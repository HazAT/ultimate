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
import { AgentMessages } from '../../messages.solid.tsx'
import subagents from '../../web.solid.tsx'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  write: vi.fn<UiWrite>(),
  view: undefined as
    | ((conversation?: number, view?: boolean) => FakeSubscription | undefined)
    | undefined,
}))

vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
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
  const activity = async () => ({ result: { 20: { turns: 1, calls: 2, cost: 0.42 } } })
  return {
    store: page,
    registry: createRegistry(),
    uiState: createUiState(harness.write),
    reads: createReads(activity as never, page),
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

async function mountParent(onTestFinished: (fn: () => void) => void, entries: EntryRecord[] = []) {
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
    entries,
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

function startRound(children: number[]): EntryRecord[] {
  const calls = children.map((child) => ({
    type: 'toolCall',
    id: `start-${child}`,
    name: 'subagent',
    arguments: { agent: 'scout', task: `Scan part ${child}`, background: true },
  }))
  return [
    {
      id: 100,
      conversationId: 10,
      kind: 'pi.assistant',
      model: [{ role: 'assistant', timestamp: 1000, stopReason: 'toolUse', content: calls }],
    },
    ...children.map((child, index) => ({
      id: 101 + index,
      conversationId: 10,
      kind: 'pi.tool-result',
      data: { diagnostics: [] },
      model: [
        {
          role: 'toolResult',
          toolCallId: `start-${child}`,
          toolName: 'subagent',
          content: [
            {
              type: 'text',
              text: `Started subagent ${child}. Its report wakes you when it answers.`,
            },
          ],
          details: { conversationId: child, background: true },
          isError: false,
          timestamp: 1050,
        },
      ],
    })),
  ] as unknown as EntryRecord[]
}

const report = (id: number, from: number, text: string, routed?: number) =>
  ({
    id,
    conversationId: 10,
    kind: 'board.message',
    input: true,
    data: { id, from, text, reply: false, delivery: 'steer', ...(routed ? { routed } : {}) },
    model: [{ role: 'user', content: text, timestamp: 61_000 }],
  }) as unknown as EntryRecord

const child = (id: number, label: string, busy: boolean): ConversationSummary => ({
  id: id as ConversationId,
  parentConversationId: 10 as ConversationId,
  ownerTaskId: id as TaskId,
  label,
  title: label,
  busy,
})

it("shows each running start's live work in its own card, opens it with a way back, then folds to its report", async ({
  onTestFinished,
}) => {
  const started = startRound([20, 30])
  const { source, page } = await mountParent(onTestFinished, started)
  const conversations = [
    { id: 10 as ConversationId, title: 'Coordinator', label: 'coordinator', busy: false },
    child(20, 'scout', true),
    child(30, 'designer', true),
  ]
  source.send('conversations', conversations)
  await settle()
  flush()

  const card = (id: number) => page.querySelector<HTMLElement>(`[data-subagent-start="${id}"]`)!
  const inlay = (id: number) => card(id).querySelector('[data-ui="live-work-inlay"]')
  expect(
    [...page.querySelectorAll<HTMLElement>('[data-subagent-start]')].map((el) =>
      Number(el.dataset.subagentStart),
    ),
  ).toEqual([20, 30])
  expect(inlay(20)?.textContent).toContain('Starting…')

  harness.view!(20, true)!.send('view', childView(20, { path: 'web/src/sdk/solid.ts' }))
  harness.view!(30, true)!.send('view', childView(30, { partialText: 'All done.' }))
  flush()
  expect(inlay(20)?.textContent).toContain('Working')
  expect(inlay(20)?.textContent).toContain('1 read')
  expect(inlay(30)?.textContent).toContain('Writing reply…')
  expect(card(20).textContent).toContain('Scan part 20')

  expect(await agent.act({ steps: [{ ref: 'Show work of #20', action: 'press' }] })).toMatchObject({
    ok: true,
  })
  flush()
  expect(inlay(20)?.querySelector('[data-ui="transcript-steps"]')?.textContent).toContain(
    'web/src/sdk/solid.ts',
  )

  page
    .querySelector<HTMLButtonElement>('[aria-label="Show conversation #30 (call start-30)"]')
    ?.click()
  await uiState.flush()
  flush()
  expect(uiState.get('shell.conversation')).toBe(30)
  store.show(30 as ConversationId)
  await settle()
  flush()
  expect(page.querySelector('[aria-label="Return to conversation #10"]')).not.toBeNull()

  store.show(10 as ConversationId)
  await settle()
  flush()
  harness.view!(10, true)!.send('view', {
    conversation: { id: 10 },
    entries: [
      ...started,
      report(110, 20, 'Returned model: openai/gpt-6\nFound **three** callers.', 209),
      report(115, 20, 'A note after the report, not its answer.'),
    ],
    docs: { 'pi.live': {} },
  } as unknown as StreamedView)
  source.send(
    'conversations',
    conversations.map((item) => (item.id === 20 ? { ...item, busy: false } : item)),
  )
  await settle()
  flush()
  expect(inlay(20)).toBeNull()
  expect(card(20).querySelector('[data-subagent-outcome]')?.textContent).toBe(
    'Found three callers.',
  )
  expect(card(20).textContent).toContain('done')
  expect(card(20).textContent).toContain('1m · $0.42')
  expect(inlay(30)).not.toBeNull()
})
