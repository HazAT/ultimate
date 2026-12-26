import type { EntryRecord } from '@earendil-works/pi-durable'
import { settle } from '@ui-sdk/core/testing'
import { createAgent } from '@ui-sdk/solid/agent'
import { flush } from 'solid-js'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import type { ToolCallView } from '@/sdk/solid'
import { Transcript, createTranscriptFrame, events } from '@/sdk/solid'
import { parseConversationId, parseEntryId } from '../../../../lib/ids.shared.ts'
import type { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { shellKeys } from '../../../../web/src/sdk/actions.ts'
import * as client from '../../../../web/src/sdk/client.ts'
import { writerNow } from '../../../../web/src/sdk/writer.ts'
import type { StreamedView } from '../../../../shared/protocol.ts'
import { Transcript as TranscriptView } from '../../../../web/src/app/transcript.solid.tsx'
import { Bubble } from '../../bubble.solid.tsx'
import { MessageImages } from '../../message-images.solid.tsx'
import { MessagesDoc } from '../../refs.ts'
import type { Message } from '../../refs.ts'
import { MessageCall } from '../../tool-cards.solid.tsx'
import messagesExtension from '../../web.solid.tsx'

const sources = vi.hoisted(() => [] as FakeSource[])
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { FakeSource, fakeSubscriptions } = await import('../../../../test/web/fake-source.ts')
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const server = fakeSubscriptions(sources)
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) =>
    server.handle(input as string, init) ?? Response.json({ entries: [] })
  const store = createStore({
    eventSource: (url) => {
      const source = new FakeSource(url)
      sources.push(source)
      return source
    },
    fetch,
  })
  return {
    api: {
      history: vi.fn<typeof client.api.history>(),
      action: vi.fn<() => Promise<Record<string, never>>>(async () => ({})),
    },
    reportWhen: () => undefined,
    store,
    uiState: createUiState(undefined),
    registry: createRegistry(),
    server,
  }
})
const { store, uiState, server } = client as typeof client & {
  server: ReturnType<typeof fakeSubscriptions>
}
const sender = parseConversationId(43)
const recipient = parseConversationId(12)
const imageEntry = parseEntryId(9)
const message: Message = {
  id: 1,
  from: sender,
  to: 'user',
  text: 'Look',
  at: 0,
  reply: false,
  state: 'delivered',
}
const agent = createAgent()

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  store.show(1 as never)
  store.start()
  sources.at(-1)!.open()
})
afterEach(() => {
  store.stop()
  vi.unstubAllGlobals()
})

it('shows a forwarded screenshot as a zoomable thumbnail from the loaded transcript', async () => {
  const shot = {
    id: imageEntry,
    conversationId: sender,
    kind: 'pi.tool-result',
    model: [
      { role: 'toolResult', content: [{ type: 'image', data: 'AAAA', mimeType: 'image/png' }] },
    ],
  } as unknown as EntryRecord
  const transcript = createTranscriptFrame(() => [shot])
  const view = renderSolid(() => (
    <Transcript value={transcript.frame}>
      <Bubble
        from={sender}
        message={{ ...message, images: { entry: imageEntry, count: 1 } }}
        running={false}
        text="Look"
      />
    </Transcript>
  ))
  expect(view.querySelector('img[alt="Forwarded image 1"]')?.getAttribute('src')).toBe(
    'data:image/png;base64,AAAA',
  )
  expect(view.querySelector('[role="dialog"][data-open]')).toBeNull()
  view.querySelector<HTMLButtonElement>('button[aria-label="Zoom Forwarded image 1"]')!.click()
  await settle()
  expect(view.querySelector('[role="dialog"][data-open] img')?.getAttribute('src')).toBe(
    'data:image/png;base64,AAAA',
  )
  expect(client.api.history).not.toHaveBeenCalled()
})

it('steps through the forwarded screenshots of a card outside the transcript', async () => {
  const shots = {
    id: imageEntry,
    conversationId: sender,
    kind: 'pi.tool-result',
    model: [
      {
        role: 'toolResult',
        content: ['AAAA', 'BBBB'].map((data) => ({ type: 'image', data, mimeType: 'image/png' })),
      },
    ],
  } as unknown as EntryRecord
  const transcript = createTranscriptFrame(() => [shots])
  const view = renderSolid(() => (
    <Transcript value={transcript.frame}>
      <MessageImages conversation={sender} entry={imageEntry} />
    </Transcript>
  ))
  expect(view.querySelector('[data-entry-id]')).toBeNull()
  view.querySelector<HTMLButtonElement>('button[aria-label="Zoom Forwarded image 1"]')!.click()
  await settle()
  const next = view.querySelector<HTMLButtonElement>('button[aria-label="Next image"]')
  expect(next).not.toBeNull()
  next!.click()
  await settle()
  expect(view.querySelector('[role="dialog"][data-open] img')?.getAttribute('src')).toBe(
    'data:image/png;base64,BBBB',
  )
})

it('keeps questions, options and sent responses together after the board trims them', async () => {
  const questions = [
    { text: 'Publish?', kind: 'confirm' },
    { text: 'When?', kind: 'text' },
  ]
  const call: ToolCallView = {
    id: 'ask-1',
    name: 'ask',
    args: { text: 'Release plan', questions },
    status: 'done',
    output: 'Asked as message 1. Your run ends with this round.',
    diagnostics: [],
    images: [],
  }
  const reply = {
    id: 2,
    from: 'user',
    re: 1,
    text: '2: Monday\n\nNote: Before lunch',
    response: { answers: [{ question: 'When?', answer: 'Monday' }], note: 'Before lunch' },
  }
  const transcript = createTranscriptFrame(() => [
    {
      kind: 'board.message',
      data: reply,
      model: [{ role: 'user', timestamp: 1 }],
    } as unknown as EntryRecord,
  ])
  server.of(1)!.send('view', {
    conversation: { id: sender },
    entries: [],
    docs: {},
  })
  const view = renderSolid(() => (
    <Transcript value={transcript.frame}>
      <MessageCall call={call} core={null} />
    </Transcript>
  ))
  await settle()
  server.of(1)!.send('doc', { kind: MessagesDoc.kind, value: { next: 302, messages: [] } })
  await settle()
  expect(view.textContent).toMatch(/You answered.*Publish\?Skipped.*When\?Monday.*Before lunch/s)
  expect(view.querySelector('textarea')).toBeNull()
  const result = await agent.act({
    steps: [{ ref: 'Options for question 1 · message 1', action: 'press' }],
  })
  expect(result.ok).toBe(true)
  expect(view.textContent).toContain('Yes')
  expect(view.textContent).toContain('No')
})

it('opens the delivered message in the recipient conversation from the agent control', async () => {
  const call: ToolCallView = {
    id: 'post-1',
    name: 'message',
    args: { to: '#12', text: message.text },
    status: 'done',
    output: 'Message 1 sent.',
    diagnostics: [],
    images: [],
  }
  const received = vi.fn<(value: unknown, writer: string) => void>()
  const entry = parseEntryId(54)
  onTestFinished(events.on('messages:open', (value) => received(value, writerNow())))
  uiState.set(shellKeys.conversation, sender)
  uiState.set(shellKeys.surface, 'board')
  const view = renderSolid(() => <MessageCall call={call} core={null} />)
  await settle()
  server.of(1)!.send('doc', {
    kind: MessagesDoc.kind,
    value: { next: 2, messages: [{ ...message, to: recipient, entry }] },
  })
  flush()
  await settle()

  expect(view.querySelector('[data-message-outgoing="1"]')?.textContent).toContain(message.text)
  const open = agent
    .snapshot()
    .find((control) => !control.offPage && control.label === "Open #12's message 1")
  const result = await agent.act({ steps: [{ ref: open!.ref, action: 'press' }] })
  expect(result.ok).toBe(true)
  expect(uiState.get(shellKeys.conversation)).toBe(recipient)
  expect(uiState.get(shellKeys.surface)).toBe('agent')
  expect(received).toHaveBeenCalledExactlyOnceWith({ conversation: recipient, entry }, 'agent')
})

it('names each bubble of one codemode script by its board message, so an agent can copy either', async () => {
  const script = {
    id: parseEntryId(54),
    conversationId: sender,
    kind: 'pi.assistant',
    model: [{ role: 'assistant', content: [], timestamp: 0 }],
  } as unknown as EntryRecord
  renderSolid(() => (
    <>
      <Bubble entry={script} from={sender} message={message} running={false} text="One" />
      <Bubble
        entry={script}
        from={sender}
        message={{ ...message, id: 2 }}
        running={false}
        text="Two"
      />
    </>
  ))
  flush()
  await settle()
  const labels = agent.snapshot().map((entry) => entry.label)
  expect(labels.filter((label) => label?.startsWith('Copy board'))).toHaveLength(2)
})

it('shows agent messages in both directions as rows between work folds, apart from the handoff', async () => {
  const branchId = parseConversationId(65)
  const parentId = parseConversationId(47)
  await client.registry.setLoaders({
    'extensions/compact-transcript/web.solid.tsx': async () => ({
      default: { compact: { when: () => true } },
    }),
    'extensions/messages/web.solid.tsx': async () => ({ default: messagesExtension }),
  })
  sources.at(-1)!.send('conversations', [
    { id: parentId, busy: false, title: 'Starter' },
    { id: branchId, busy: false, title: 'Branch' },
  ] as never)
  const usage = {
    input: 100,
    output: 10,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 110,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  }
  const stream = server.of(1)!
  stream.send('view', {
    conversation: { id: branchId },
    entries: [
      { id: 1, conversationId: branchId, kind: 'pi.reset' },
      {
        id: 2,
        conversationId: branchId,
        kind: 'pi.system',
        model: [{ role: 'system', content: 'System', timestamp: 1 }],
      },
      {
        id: 3,
        conversationId: branchId,
        kind: 'board.message',
        data: { id: 10, from: parentId, text: 'Initial handoff brief' },
        model: [{ role: 'user', content: 'Initial handoff brief', timestamp: 2 }],
      },
      {
        id: 4,
        conversationId: branchId,
        kind: 'pi.assistant',
        model: [
          {
            role: 'assistant',
            stopReason: 'toolUse',
            timestamp: 3,
            usage,
            content: [{ type: 'toolCall', id: 'c1', name: 'read', arguments: { path: 'a.ts' } }],
          },
        ],
      },
      {
        id: 5,
        conversationId: branchId,
        kind: 'board.message',
        data: { id: 11, from: parentId, text: 'Mid-run steer', delivery: 'steer' },
        model: [{ role: 'user', content: 'Mid-run steer', timestamp: 4 }],
      },
      {
        id: 6,
        conversationId: branchId,
        kind: 'pi.assistant',
        model: [
          {
            role: 'assistant',
            stopReason: 'toolUse',
            timestamp: 5,
            usage,
            content: [
              { type: 'toolCall', id: 'c2', name: 'read', arguments: { path: 'b.ts' } },
              {
                type: 'toolCall',
                id: 'c3',
                name: 'message',
                arguments: { to: '#47', text: 'Done with **b.ts**, report follows' },
              },
            ],
          },
        ],
      },
      {
        id: 9,
        conversationId: branchId,
        kind: 'pi.tool-result',
        model: [
          {
            role: 'toolResult',
            toolCallId: 'c3',
            toolName: 'message',
            content: [{ type: 'text', text: 'Message 12 sent to #47.' }],
            timestamp: 6,
          },
        ],
      },
      {
        id: 7,
        conversationId: branchId,
        kind: 'pi.assistant',
        model: [
          {
            role: 'assistant',
            stopReason: 'toolUse',
            timestamp: 6,
            usage,
            content: [{ type: 'toolCall', id: 'c4', name: 'read', arguments: { path: 'c.ts' } }],
          },
        ],
      },
      {
        id: 8,
        conversationId: branchId,
        kind: 'pi.assistant',
        model: [
          {
            role: 'assistant',
            stopReason: 'stop',
            timestamp: 7,
            usage,
            content: [{ type: 'text', text: 'Finished.' }],
          },
        ],
      },
    ],
    docs: {},
  } as unknown as StreamedView)
  const view = renderSolid(() => <TranscriptView />)
  flush()
  await settle()

  const handoff = view.querySelector('[data-handoff="10"]')
  expect(handoff).not.toBeNull()
  expect(handoff?.closest('[data-run-last]')).toBeNull()

  const toggles = [...view.querySelectorAll('button[data-ui="transcript-meta"]')]
  expect(toggles.map((toggle) => toggle.textContent)).toEqual([
    expect.stringContaining('1 read'),
    expect.stringContaining('1 read'),
    expect.stringContaining('1 read'),
  ])
  expect(toggles.some((toggle) => toggle.textContent?.includes('update'))).toBe(false)

  const incoming = view.querySelector<HTMLButtonElement>(
    'button[aria-label="Message from #47 (entry 5)"]',
  )
  expect(incoming?.textContent).toContain('Mid-run steer')
  expect(incoming?.closest('[data-ui="transcript-steps"]')).toBeNull()
  expect(view.querySelector('[data-message-input="11"]')).toBeNull()
  incoming!.click()
  flush()
  expect(view.querySelector('[data-message-input="11"]')).not.toBeNull()

  const outgoing = view.querySelector<HTMLButtonElement>(
    'button[aria-label="Message to #47 (call c3)"]',
  )
  expect(outgoing?.textContent).toContain('Done with b.ts, report follows')
  expect(outgoing?.closest('[data-ui="transcript-steps"]')).toBeNull()
  expect(view.querySelector('[data-message-body]')?.textContent).not.toContain('report follows')
  expect(view.querySelectorAll('button[aria-label="Message to #47 (call c3)"]')).toHaveLength(1)
})
