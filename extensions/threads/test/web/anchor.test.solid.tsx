import type { ConversationId, EntryRecord } from '@earendil-works/pi-durable'
import { settle } from '@ui-sdk/core/testing'
import { createAgent } from '@ui-sdk/solid/agent'
import { flush, Show } from 'solid-js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { parseConversationId, parseEntryId } from '../../../../lib/ids.shared.ts'
import { UI_REVISION } from '../../../../shared/protocol.ts'
import type { UiUpdateRequest } from '../../../../shared/protocol.ts'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import type { UiWrite } from '../../../../web/src/sdk/ui-state.ts'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  server: undefined as ReturnType<typeof fakeSubscriptions> | undefined,
  writes: [] as UiUpdateRequest['ops'],
  write: vi.fn<UiWrite>(),
  history: vi.fn<(path: string) => Response | Promise<Response>>(),
}))

vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { answerReadsWith } = await import('../../../../test/web/fake-source.ts')
  const fetch = answerReadsWith(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path =
      typeof input === 'string' ? input : input instanceof Request ? input.url : input.href
    if (path.includes('/history?')) return harness.history(path)
    if (path === '/api/extensions/conversations/actions/activity')
      return Response.json({ result: {} })
    return harness.server?.handle(path, init) ?? Response.json({ ok: true })
  })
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
    uiState: createUiState(harness.write),
  }
})

import { registry, store, uiState } from '../../../../web/src/sdk/client.ts'
import { ConversationScope, createTranscriptFrame, ExtensionName, Transcript } from '@/sdk/solid'
import { ThreadStartCard } from '../../../messages/ui.solid.tsx'
import { ThreadAnchor } from '../../anchor.solid.tsx'
import { StartEntry } from '../../entries.shared.ts'
import { useOpenThread } from '../../state.solid.tsx'
import threads from '../../web.solid.tsx'
import { ForkMarker } from '../../../lineage/fork.solid.tsx'

const agent = createAgent()
const server = fakeSubscriptions(harness.sources)
harness.server = server
const source = parseConversationId(10)
const forked = parseConversationId(11)
const posted = parseConversationId(12)
const plainFork = parseConversationId(13)
const answerId = parseEntryId(100)
const userId = parseEntryId(101)
const callId = parseEntryId(102)
const resultId = parseEntryId(103)
const PNG_1X1 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII='
const usage = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
}

function assistant(
  id: number,
  conversation: ConversationId,
  content: unknown[],
  stopReason = 'stop',
): EntryRecord {
  return {
    id: parseEntryId(id),
    conversationId: conversation,
    kind: 'pi.assistant',
    data: {},
    model: [
      {
        role: 'assistant',
        content,
        api: 'responses',
        provider: 'faux',
        model: 'faux-1',
        usage,
        stopReason,
        timestamp: 1_700_000_000_000,
      },
    ],
  } as EntryRecord
}

function user(id: number, conversation: ConversationId, content: unknown): EntryRecord {
  return {
    id: parseEntryId(id),
    conversationId: conversation,
    kind: 'pi.user',
    data: {},
    model: [{ role: 'user', content, timestamp: 1_700_000_000_000 }],
  } as EntryRecord
}

const answer = assistant(answerId, source, [
  { type: 'thinking', thinking: 'Private reasoning' },
  { type: 'text', text: '## Plan\n\n- **Bold point** with `code`\n- Second point' },
])
const question = user(userId, source, [
  { type: 'text', text: 'Look at this screenshot' },
  { type: 'image', data: PNG_1X1, mimeType: 'image/png' },
])
const caller = assistant(
  callId,
  source,
  [
    { type: 'text', text: 'Reading the file' },
    { type: 'toolCall', id: 'call-1', name: 'read', arguments: { path: 'a.ts' } },
  ],
  'toolUse',
)
const result: EntryRecord = {
  id: resultId,
  conversationId: source,
  kind: 'pi.tool-result',
  data: {},
  model: [
    {
      role: 'toolResult',
      toolCallId: 'call-1',
      toolName: 'read',
      content: [{ type: 'text', text: 'ok' }],
      isError: false,
      timestamp: 1_700_000_001_000,
    },
  ],
}
const sourceEntries = [answer, question, caller, result]

function start(id: number, conversation: ConversationId, data: Record<string, unknown>) {
  return {
    id: parseEntryId(id),
    conversationId: conversation,
    kind: StartEntry.kind,
    data: { source, at: answerId, ...data },
    model: [{ role: 'user', content: 'You are now a thread', timestamp: 1_700_000_000_000 }],
  } as EntryRecord
}

beforeEach(async () => {
  harness.writes.length = 0
  let rev = 0
  harness.write.mockReset()
  harness.write.mockImplementation(async ({ ops }) => {
    harness.writes.push(...ops)
    return { ok: true, rev: ++rev }
  })
  harness.history.mockReset()
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
  await registry.setLoaders({
    'extensions/threads/web.solid.tsx': async () => ({ default: threads }),
  })
  uiState.restarted()
  uiState.receive({ [UI_REVISION]: rev })
  store.start()
  harness.sources.at(-1)!.open()
  harness.sources.at(-1)!.send('conversations', [
    { id: source, busy: false, title: 'Main' },
    {
      id: forked,
      busy: false,
      label: 'thread',
      title: 'Follow-up',
      forkOf: { conversationId: source, at: answerId },
    },
    {
      id: plainFork,
      busy: false,
      title: 'Plain fork',
      forkOf: { conversationId: source, at: answerId },
    },
  ])
  store.show(source)
  flush()
})

afterEach(async () => {
  await uiState.flush()
  store.stop()
  vi.unstubAllGlobals()
})

async function mount(entries: readonly EntryRecord[], children: () => unknown) {
  const { frame } = createTranscriptFrame(() => entries)
  const view = renderSolid(() => (
    <ExtensionName value="threads">
      <ConversationScope value={source}>
        <Transcript value={frame}>{children() as never}</Transcript>
      </ConversationScope>
    </ExtensionName>
  ))
  await settle()
  flush()
  return view
}

it('shows an assistant answer as the anchor: formatted text and copy, no thinking, no thread card or thread action', async () => {
  const view = await mount(sourceEntries, () => <ThreadAnchor id={answerId} source={source} />)
  const anchor = view.querySelector(`[data-thread-anchor="${answerId}"]`)!
  expect(anchor.querySelector('h2')?.textContent).toBe('Plan')
  expect(anchor.querySelector('strong')?.textContent).toBe('Bold point')
  expect(anchor.querySelectorAll('li')).toHaveLength(2)
  expect(anchor.textContent).not.toContain('Private reasoning')
  expect(anchor.querySelector(`[aria-label="Copy message #${answerId}"]`)).not.toBeNull()
  expect(anchor.querySelector('[data-thread-host]')).toBeNull()
  expect(anchor.querySelector('[data-thread-action]')).toBeNull()
})

it('shows a user message with its image, and a tool result as the message that called it', async () => {
  const view = await mount(sourceEntries, () => (
    <>
      <ThreadAnchor id={userId} source={source} />
      <ThreadAnchor id={resultId} source={source} />
    </>
  ))
  const asked = view.querySelector(`[data-thread-anchor="${userId}"]`)!
  expect(asked.textContent).toContain('Look at this screenshot')
  expect(asked.querySelector('[data-zoom-image]')).not.toBeNull()
  const called = view.querySelector(`[data-thread-anchor="${resultId}"]`)!
  expect(called.textContent).toContain('Reading the file')
  expect(called.querySelector('[data-tool-call-id="call-1"]')).not.toBeNull()
})

it('fetches an anchor missing from the loaded transcript, and falls back to a link when it cannot be found', async () => {
  harness.history.mockImplementation((path) =>
    path.includes(`/conversations/${source}/history?before=${resultId + 1}`)
      ? Response.json({ entries: [result, caller] })
      : Response.json({ error: 'gone' }, { status: 500 }),
  )
  const view = await mount([], () => (
    <>
      <ThreadAnchor id={resultId} source={source} />
      <ThreadAnchor id={userId} source={source} />
    </>
  ))
  await settle()
  flush()
  expect(harness.history).toHaveBeenCalledTimes(2)
  expect(view.querySelector(`[data-thread-anchor="${resultId}"]`)?.textContent).toContain(
    'Reading the file',
  )
  const missing = view.querySelector(`[data-thread-anchor="${userId}"]`)!
  expect(missing.querySelector('[data-thread-anchor-missing]')).not.toBeNull()
  expect(
    missing.querySelector(`[aria-label="Open message #${userId} in #${source}"]`),
  ).not.toBeNull()
})

const threadStart = threads.entries!['threads.start']
const threadUser = threads.entries!['pi.user']

it('opens an entry-forked thread with its anchor, a live reply count, the collapsed context and the first message as a real turn', async () => {
  const head = start(200, forked, { replyTo: answerId })
  const first = user(201, forked, 'Why the second point?')
  const reply = assistant(202, forked, [{ type: 'text', text: 'Because.' }])
  const { frame } = createTranscriptFrame(() => [...sourceEntries, head, first, reply])
  const ThreadStartRow = threadStart
  const UserRow = threadUser
  const view = renderSolid(() => (
    <ExtensionName value="threads">
      <ConversationScope value={forked}>
        <Transcript value={frame}>
          <ThreadStartRow core={null} entry={head} />
          <UserRow core={<p data-core-user>Why the second point?</p>} entry={first} />
        </Transcript>
      </ConversationScope>
    </ExtensionName>
  ))
  await settle()
  flush()
  const top = view.querySelector(`[data-thread-head="${forked}"]`)!
  const anchorEl = top.querySelector(`[data-thread-anchor="${answerId}"]`)!
  const dividerEl = top.querySelector('[data-thread-replies-divider]')!
  const card = top.querySelector('[data-thread-start]')!
  expect(anchorEl.textContent).toContain('Second point')
  expect(dividerEl.textContent).toBe('2 replies')
  expect(card.compareDocumentPosition(anchorEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(
    anchorEl.compareDocumentPosition(dividerEl) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy()
  expect(view.querySelector('[data-core-user]')).not.toBeNull()

  expect(card.textContent).not.toContain('So far')
  expect(card.textContent).not.toContain('First message')
  const toggle = agent
    .snapshot()
    .find((row) => !row.offPage && row.label === `Thread context of #${source}`)!
  expect(await agent.act({ steps: [{ ref: toggle.ref, action: 'press' }] })).toMatchObject({
    ok: true,
  })
  flush()
  for (const section of ['So far', 'System prompt', 'Project memory', 'Context at start'])
    expect(card.textContent).toContain(section)
  expect(card.textContent).not.toContain('First message')
  expect(
    card.querySelector(`[aria-label="Source conversation #${source} of thread start ${first.id}"]`),
  ).not.toBeNull()
})

it('shows a composer-started thread with only the context strip above its first message', async () => {
  const head = start(300, posted, { posted: true })
  const first = user(301, posted, 'Started from the composer')
  const { frame } = createTranscriptFrame(() => [...sourceEntries, head, first])
  const ThreadStartRow = threadStart
  const view = renderSolid(() => (
    <ExtensionName value="threads">
      <ConversationScope value={posted}>
        <Transcript value={frame}>
          <ThreadStartRow core={null} entry={head} />
        </Transcript>
      </ConversationScope>
    </ExtensionName>
  ))
  await settle()
  flush()
  expect(view.querySelector('[data-thread-start]')).not.toBeNull()
  expect(view.querySelector('[data-thread-anchor]')).toBeNull()
  expect(view.querySelector('[data-thread-replies-divider]')).toBeNull()
})

it('starts the context strip closed and keeps a thread start card mounted while its summary arrives', async () => {
  const head = start(200, forked, { replyTo: answerId })
  const first = user(201, forked, 'Hello')
  const { frame } = createTranscriptFrame(() => [head, first])
  const [summary, setSummary] = (await import('solid-js')).createSignal<string | undefined>()
  const view = renderSolid(() => (
    <ExtensionName value="threads">
      <ConversationScope value={forked}>
        <Transcript value={frame}>
          <ThreadStartCard
            handoff={{ reset: head, brief: first }}
            onOpenSource={() => {}}
            source={source}
            summary={summary()}
          />
        </Transcript>
      </ConversationScope>
    </ExtensionName>
  ))
  await settle()
  flush()
  const card = view.querySelector('[data-thread-start]')!
  expect(card.getAttribute('data-open')).toBeNull()
  setSummary('What came before')
  flush()
  expect(view.querySelector('[data-thread-start]')).toBe(card)
})

it('opens a draft from the Thread action with the writer attributed, and a refused write leaves nothing open', async () => {
  let mounts = 0
  const ThreadAction = threads.messageActions![0]
  function Shown() {
    const { current } = useOpenThread()
    return (
      <Show keyed when={current()}>
        {(item) => {
          mounts++
          return <span data-shown={'at' in item ? item.at : item.thread} />
        }}
      </Show>
    )
  }
  const { frame } = createTranscriptFrame(() => sourceEntries)
  const view = renderSolid(() => (
    <ExtensionName value="threads">
      <Transcript value={frame}>
        <ThreadAction entry={question} text="Look at this screenshot" />
        <ConversationScope value={source}>
          <Shown />
        </ConversationScope>
      </Transcript>
    </ExtensionName>
  ))
  await settle()
  flush()
  const action = () =>
    agent.snapshot().find((row) => !row.offPage && row.label === `Thread on message #${userId}`)!

  harness.write.mockRejectedValueOnce(new Error('denied'))
  expect(await agent.act({ steps: [{ ref: action().ref, action: 'press' }] })).toMatchObject({
    ok: true,
  })
  await uiState.flush()
  flush()
  expect(view.querySelector('[data-shown]')).toBeNull()

  harness.writes.length = 0
  expect(await agent.act({ steps: [{ ref: action().ref, action: 'press' }] })).toMatchObject({
    ok: true,
  })
  await uiState.flush()
  flush()
  expect(harness.writes).toContainEqual(
    expect.objectContaining({
      key: 'ext.threads.draft',
      value: { [source]: userId },
      who: 'agent',
    }),
  )
  expect(view.querySelector('[data-shown]')?.getAttribute('data-shown')).toBe(String(userId))

  mounts = 0
  harness.writes.length = 0
  view.querySelector<HTMLButtonElement>(`[data-thread-action="${userId}"]`)!.click()
  await uiState.flush()
  expect(harness.writes.every((op) => op.who === 'person')).toBe(true)

  uiState.receive({ [UI_REVISION]: 99, 'ext.threads.draft': { [source]: userId } })
  flush()
  expect(mounts).toBe(0)
  expect(view.querySelector('[data-shown]')?.getAttribute('data-shown')).toBe(String(userId))
})

it('keeps the fork line on ordinary forks and leaves it off threads', async () => {
  const { frame } = createTranscriptFrame(() => sourceEntries)
  const view = renderSolid(() => (
    <ExtensionName value="lineage">
      <Transcript value={frame}>
        <div data-plain>
          <ConversationScope value={plainFork}>
            <ForkMarker />
          </ConversationScope>
        </div>
        <div data-thread>
          <ConversationScope value={forked}>
            <ForkMarker />
          </ConversationScope>
        </div>
      </Transcript>
    </ExtensionName>
  ))
  await settle()
  flush()
  expect(view.querySelector(`[data-plain] [data-fork-marker="${source}"]`)).not.toBeNull()
  expect(view.querySelector('[data-thread] [data-fork-marker]')).toBeNull()
})
