import type { EntryRecord } from '@earendil-works/pi-durable'
import { settle } from '@ui-sdk/core/testing'
import { createAgent } from '@ui-sdk/solid/agent'
import { flush } from 'solid-js'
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
    if (path === '/api/extensions/conversations/actions/activity') {
      const {
        args: { ids },
      } = JSON.parse(init!.body as string) as { args: { ids: number[] } }
      return Response.json({
        result: Object.fromEntries(ids.map((id) => [id, { turns: 3 }])),
      })
    }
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

import { Show } from 'solid-js'
import { registry, store, uiState } from '../../../../web/src/sdk/client.ts'
import {
  ConversationScope,
  createTranscriptFrame,
  defineWebExtension,
  ExtensionName,
  ROOT,
  Transcript,
} from '@/sdk/solid'
import { featureAccent, featureHue } from '../../../../lib/conversation-ref.web.ts'
import { OverviewDoc } from '../../../conversations/refs.ts'
import { NoteEntry } from '../../entries.shared.ts'
import { NoteRow } from '../../note.solid.tsx'
import { RepliesMark, SidebarThreads, ThreadedMessage } from '../../rows.solid.tsx'
import { useInlineThreadHosts, useOpenThread } from '../../state.solid.tsx'

const agent = createAgent()
const server = fakeSubscriptions(harness.sources)
harness.server = server
const source = parseConversationId(10)
const postedThread = parseConversationId(11)
const ordinaryThread = parseConversationId(12)
const assistantThread = parseConversationId(13)
const ordinaryEntry = parseEntryId(100)
const postedEntryId = parseEntryId(101)
const assistantEntryId = parseEntryId(102)
const toolResultEntryId = parseEntryId(103)
const customEntryId = parseEntryId(104)
const stream = () => harness.sources.at(-1)!

const PNG_1X1 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII='

function postedEntry(
  overrides: { text?: string; images?: { data: string; mimeType: string }[] } = {},
): EntryRecord {
  const text = overrides.text ?? 'Check #123 and the screenshot'
  return {
    id: postedEntryId,
    conversationId: source,
    kind: NoteEntry.kind,
    data: {
      thread: postedThread,
      event: 'started',
      title: text,
      message: {
        text,
        ...(overrides.images ? { images: overrides.images } : {}),
      },
    },
    model: [{ role: 'user', content: 'Note: started', timestamp: 1_700_000_000_000 }],
  }
}

const copyText = vi.fn<() => Promise<void>>()

beforeEach(async () => {
  harness.writes.length = 0
  let rev = 0
  harness.write.mockReset()
  harness.write.mockImplementation(async ({ ops }) => {
    harness.writes.push(...ops)
    return { ok: true, rev: ++rev }
  })
  copyText.mockReset().mockResolvedValue(undefined)
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: copyText },
    configurable: true,
  })
  await registry.setLoaders({
    'extensions/links/web.solid.tsx': async () => ({
      default: defineWebExtension({
        link: (props) => <a href={props.href}>{props.children}</a>,
      }),
    }),
    'extensions/threads/web.solid.tsx': async () => ({
      default: defineWebExtension({
        panels: [{ id: 'threads', title: 'Thread', tab: false, component: () => null }],
      }),
    }),
  })
  uiState.restarted()
  uiState.receive({ [UI_REVISION]: rev })
  store.start()
  stream().open()
  stream().send('conversations', [
    { id: source, busy: false, title: 'Main' },
    {
      id: postedThread,
      busy: false,
      label: 'thread',
      title: 'Check #123 and the screenshot',
      forkOf: { conversationId: source, at: ordinaryEntry },
      answerAt: 1_700_000_060_000,
    },
    {
      id: ordinaryThread,
      busy: false,
      label: 'thread',
      title: 'Side question',
      forkOf: { conversationId: source, at: customEntryId },
      answerAt: 1_700_000_060_000,
    },
    {
      id: assistantThread,
      busy: false,
      label: 'thread',
      title: 'Assistant follow-up',
      forkOf: { conversationId: source, at: toolResultEntryId },
      answerAt: 1_700_000_060_000,
    },
  ])
  store.show(source)
  flush()
})

afterEach(async () => {
  await uiState.flush()
  window.getSelection()?.removeAllRanges()
  store.stop()
  vi.unstubAllGlobals()
})

it('opens the thread on card click, skips interactive children and text selection, and does not duplicate RepliesMark', async () => {
  const entry = postedEntry({ images: [{ data: PNG_1X1, mimeType: 'image/png' }] })
  const { frame } = createTranscriptFrame(() => [entry])
  const view = renderSolid(() => (
    <ExtensionName value="threads">
      <ConversationScope value={source}>
        <Transcript value={frame}>
          <NoteRow core={null} entry={entry} />
          <RepliesMark conversation={source} entry={postedEntryId} />
          <RepliesMark conversation={source} entry={customEntryId} />
        </Transcript>
      </ConversationScope>
    </ExtensionName>
  ))
  await settle()
  flush()

  expect(view.querySelectorAll(`[data-thread-replies="${postedEntryId}"]`)).toHaveLength(1)
  expect(view.querySelector(`[data-thread-replies="${customEntryId}"]`)?.textContent).toContain(
    'Side question',
  )
  expect(view.querySelector(`[data-thread-posted="${postedEntryId}"]`)?.textContent).toContain(
    '3 replies',
  )

  const card = view.querySelector(`[data-thread-posted="${postedEntryId}"]`)!
  const imageButton = card.querySelector<HTMLButtonElement>('[data-zoom-image]')!
  imageButton.click()
  await settle()
  flush()
  await uiState.flush()
  expect(harness.writes).toEqual([])
  expect(document.querySelector('[role="dialog"]')).not.toBeNull()
  document.querySelector<HTMLButtonElement>('[aria-label="Close image viewer"]')?.click()
  await settle()
  flush()

  const copyButton = card.querySelector<HTMLButtonElement>(
    `[aria-label="Copy message #${postedEntryId}"]`,
  )!
  copyButton.click()
  await uiState.flush()
  expect(copyText).toHaveBeenCalledOnce()
  expect(harness.writes).toEqual([])

  const link = card.querySelector<HTMLAnchorElement>('a')!
  expect(link).not.toBeNull()
  link.addEventListener('click', (event) => event.preventDefault(), { once: true })
  link.click()
  await uiState.flush()
  expect(harness.writes).toEqual([])

  const textNode = card.querySelector('p')!.firstChild!
  const range = document.createRange()
  range.setStart(textNode, 0)
  range.setEnd(textNode, 5)
  const selection = window.getSelection()!
  selection.removeAllRanges()
  selection.addRange(range)
  card.querySelector('p')!.click()
  await uiState.flush()
  expect(harness.writes).toEqual([])
  selection.removeAllRanges()

  card.querySelector('p')!.click()
  await uiState.flush()
  flush()
  expect(harness.writes).toContainEqual(
    expect.objectContaining({
      key: 'ext.threads.open',
      value: { [source]: postedThread },
      who: 'person',
    }),
  )
  expect(harness.writes.every((op) => op.who === 'person')).toBe(true)
  expect(card.querySelector(`[data-thread="${postedThread}"]`)?.getAttribute('data-selected')).toBe(
    'true',
  )
})

it('records agent attribution via the footer button without double-firing and reverts cleanly on a rejected write', async () => {
  const entry = postedEntry()
  const { frame } = createTranscriptFrame(() => [entry])
  const view = renderSolid(() => (
    <ExtensionName value="threads">
      <ConversationScope value={source}>
        <Transcript value={frame}>
          <NoteRow core={null} entry={entry} />
        </Transcript>
      </ConversationScope>
    </ExtensionName>
  ))
  await settle()
  flush()

  const openButton = agent
    .snapshot()
    .find(
      (row) =>
        !row.offPage && row.label === `Open thread #${postedThread}: Check #123 and the screenshot`,
    )
  expect(openButton).toBeDefined()

  harness.write.mockRejectedValueOnce(new Error('denied'))
  expect(await agent.act({ steps: [{ ref: openButton!.ref, action: 'press' }] })).toMatchObject({
    ok: true,
  })
  await uiState.flush()
  flush()
  expect(
    view.querySelector(`[data-thread="${postedThread}"]`)?.getAttribute('data-selected'),
  ).toBeNull()

  harness.writes.length = 0
  expect(await agent.act({ steps: [{ ref: openButton!.ref, action: 'press' }] })).toMatchObject({
    ok: true,
  })
  await uiState.flush()
  flush()
  expect(harness.writes.filter((op) => op.key === 'ext.threads.open')).toEqual([
    expect.objectContaining({
      key: 'ext.threads.open',
      value: { [source]: postedThread },
      who: 'agent',
    }),
  ])
  expect(harness.writes.every((op) => op.who === 'agent')).toBe(true)
  expect(view.querySelector(`[data-thread="${postedThread}"]`)?.getAttribute('data-selected')).toBe(
    'true',
  )
})

it('wraps assistant messages with forked threads (including closing tool-result forks) and avoids duplicate RepliesMark', async () => {
  const assistantEntry: EntryRecord = {
    id: assistantEntryId,
    conversationId: source,
    kind: 'pi.assistant',
    data: {},
    model: [
      {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Answer text' },
          { type: 'toolCall', id: 'call-1', name: 'read', arguments: {} },
        ],
        api: 'responses',
        provider: 'faux',
        model: 'faux-1',
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: 'toolUse',
        timestamp: 1_700_000_000_000,
      },
    ],
  }
  const toolResultEntry: EntryRecord = {
    id: toolResultEntryId,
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
  const { frame } = createTranscriptFrame(() => [assistantEntry, toolResultEntry])
  const view = renderSolid(() => (
    <ExtensionName value="threads">
      <ConversationScope value={source}>
        <Transcript value={frame}>
          <ThreadedMessage
            core={
              <section>
                <p>Assistant answer body</p>
                <div data-ui="tool">
                  <span>tool output</span>
                </div>
              </section>
            }
            entry={assistantEntry}
          />
          <RepliesMark conversation={source} entry={assistantEntryId} />
        </Transcript>
      </ConversationScope>
    </ExtensionName>
  ))
  await settle()
  flush()

  expect(view.querySelectorAll(`[data-thread-replies="${assistantEntryId}"]`)).toHaveLength(1)
  const host = view.querySelector(`[data-thread-host="${assistantEntryId}"]`)!
  expect(host).not.toBeNull()
  expect(host.textContent).toContain('Assistant follow-up')

  host.querySelector<HTMLElement>('[data-ui="tool"] span')!.click()
  await uiState.flush()
  expect(harness.writes).toEqual([])

  host.querySelector('p')!.click()
  await uiState.flush()
  flush()
  expect(harness.writes).toContainEqual(
    expect.objectContaining({
      key: 'ext.threads.open',
      value: { [source]: assistantThread },
      who: 'person',
    }),
  )
  expect(host.getAttribute('data-selected')).toBe('true')
})

it('places the unified thread card on the visible compact fragment when trailing tool calls collapse', async () => {
  await registry.setLoaders({
    'extensions/compact/web.solid.tsx': async () => ({
      default: defineWebExtension({
        compact: {
          when: () => true,
          tools: ['ask'],
        },
      }),
    }),
    'extensions/threads/web.solid.tsx': async () => ({
      default: defineWebExtension({
        panels: [{ id: 'threads', title: 'Thread', tab: false, component: () => null }],
      }),
    }),
  })
  const splitEntry: EntryRecord = {
    id: assistantEntryId,
    conversationId: source,
    kind: 'pi.assistant',
    data: {},
    model: [
      {
        role: 'assistant',
        content: [
          { type: 'toolCall', id: 'call-ask', name: 'ask', arguments: {} },
          { type: 'toolCall', id: 'call-read', name: 'read', arguments: {} },
        ],
        api: 'responses',
        provider: 'faux',
        model: 'faux-1',
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: 'toolUse',
        timestamp: 1_700_000_000_000,
      },
    ],
  }
  const toolResultEntry: EntryRecord = {
    id: toolResultEntryId,
    conversationId: source,
    kind: 'pi.tool-result',
    data: {},
    model: [
      {
        role: 'toolResult',
        toolCallId: 'call-read',
        toolName: 'read',
        content: [{ type: 'text', text: 'ok' }],
        isError: false,
        timestamp: 1_700_000_001_000,
      },
    ],
  }
  const { frame } = createTranscriptFrame(() => [splitEntry, toolResultEntry])
  const view = renderSolid(() => (
    <ExtensionName value="threads">
      <ConversationScope value={source}>
        <Transcript value={frame}>
          <div data-visible-part>
            <ThreadedMessage blocks={[0]} core={<p>Visible ask card</p>} entry={splitEntry} />
          </div>
          <div data-collapsed-part>
            <ThreadedMessage blocks={[1]} core={<p>Collapsed read call</p>} entry={splitEntry} />
          </div>
          <RepliesMark conversation={source} entry={assistantEntryId} />
        </Transcript>
      </ConversationScope>
    </ExtensionName>
  ))
  await settle()
  flush()

  expect(
    view.querySelector(`[data-visible-part] [data-thread-host="${assistantEntryId}"]`),
  ).not.toBeNull()
  expect(
    view.querySelector(`[data-collapsed-part] [data-thread-host="${assistantEntryId}"]`),
  ).toBeNull()
  expect(view.querySelectorAll(`[data-thread-replies="${assistantEntryId}"]`)).toHaveLength(1)
})

it('keeps reply markers outside collapsed work when a thread forks on a fully folded tool call or its result', async () => {
  await registry.setLoaders({
    'extensions/compact/web.solid.tsx': async () => ({
      default: defineWebExtension({
        compact: {
          when: () => true,
          tools: ['ask'],
        },
      }),
    }),
    'extensions/threads/web.solid.tsx': async () => ({
      default: defineWebExtension({
        panels: [{ id: 'threads', title: 'Thread', tab: false, component: () => null }],
      }),
    }),
  })
  const foldedEntry: EntryRecord = {
    id: assistantEntryId,
    conversationId: source,
    kind: 'pi.assistant',
    data: {},
    model: [
      {
        role: 'assistant',
        content: [{ type: 'toolCall', id: 'call-read', name: 'read', arguments: {} }],
        api: 'responses',
        provider: 'faux',
        model: 'faux-1',
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: 'toolUse',
        timestamp: 1_700_000_000_000,
      },
    ],
  }
  const toolResultEntry: EntryRecord = {
    id: toolResultEntryId,
    conversationId: source,
    kind: 'pi.tool-result',
    data: {},
    model: [
      {
        role: 'toolResult',
        toolCallId: 'call-read',
        toolName: 'read',
        content: [{ type: 'text', text: 'ok' }],
        isError: false,
        timestamp: 1_700_000_001_000,
      },
    ],
  }
  const { frame } = createTranscriptFrame(() => [foldedEntry, toolResultEntry])
  function HostsProbe() {
    const hosts = useInlineThreadHosts()
    return <span data-inline-hosts={[...hosts()].join(',')} />
  }
  const view = renderSolid(() => (
    <ExtensionName value="threads">
      <ConversationScope value={source}>
        <Transcript value={frame}>
          <HostsProbe />
          <div data-inside-fold>
            <ThreadedMessage core={<p>Folded read call</p>} entry={foldedEntry} />
          </div>
          <div data-outside-mark>
            <RepliesMark conversation={source} entry={assistantEntryId} />
          </div>
        </Transcript>
      </ConversationScope>
    </ExtensionName>
  ))
  await settle()
  flush()

  expect(view.querySelector('[data-inline-hosts]')?.getAttribute('data-inline-hosts')).toBe('')
  expect(
    view.querySelector(`[data-inside-fold] [data-thread-host="${assistantEntryId}"]`),
  ).toBeNull()
  expect(
    view.querySelector(`[data-outside-mark] [data-thread-replies="${assistantEntryId}"]`),
  ).not.toBeNull()
})

it('keeps the open thread panel mounted across uiState server confirmations', async () => {
  let mounts = 0
  function Probe() {
    const { current, open } = useOpenThread()
    return (
      <div>
        <button
          id="open-probe"
          onClick={() => open(source, { thread: postedThread })}
          type="button"
        >
          open
        </button>
        <Show when={current()} keyed>
          {(item) => {
            mounts++
            return <span data-probe={'thread' in item ? item.thread : item.at} />
          }}
        </Show>
      </div>
    )
  }
  const view = renderSolid(() => (
    <ExtensionName value="threads">
      <ConversationScope value={source}>
        <Probe />
      </ConversationScope>
    </ExtensionName>
  ))
  await settle()
  flush()

  view.querySelector<HTMLButtonElement>('#open-probe')!.click()
  await uiState.flush()
  flush()
  expect(mounts).toBe(1)

  uiState.receive({
    [UI_REVISION]: 99,
    'ext.threads.open': { [source]: postedThread },
    'ext.threads.draft': {},
    'shell.panel': 'threads',
    'shell.panelOpen': true,
  })
  flush()
  expect(mounts).toBe(1)
})

it('tags thread cards, reply rows and sidebar rows with the thread or its newest branch feature', async () => {
  const branch = (id: number, of: number, label?: string) => ({
    id: parseConversationId(id),
    busy: false,
    ...(label ? { label } : {}),
    branchOf: { conversationId: parseConversationId(of), at: ordinaryEntry },
  })
  stream().send('conversations', [
    { id: source, busy: false, title: 'Main' },
    {
      id: postedThread,
      busy: false,
      label: 'thread',
      title: 'Check #123 and the screenshot',
      forkOf: { conversationId: source, at: ordinaryEntry },
      answerAt: 1_700_000_060_000,
    },
    {
      id: ordinaryThread,
      busy: false,
      label: 'thread',
      title: 'Side question',
      forkOf: { conversationId: source, at: customEntryId },
      answerAt: 1_700_000_050_000,
    },
    {
      id: assistantThread,
      busy: false,
      label: 'thread',
      title: 'Assistant follow-up',
      forkOf: { conversationId: source, at: toolResultEntryId },
      answerAt: 1_700_000_040_000,
    },
    {
      id: parseConversationId(14),
      busy: false,
      label: 'thread',
      title: 'Host thread',
      forkOf: { conversationId: source, at: assistantEntryId },
      answerAt: 1_700_000_030_000,
    },
    branch(20, 12),
    branch(21, 12),
    branch(22, 12, 'thread'),
    branch(23, 12),
    branch(24, 14),
  ])
  const entry = postedEntry()
  const hostEntry: EntryRecord = {
    id: assistantEntryId,
    conversationId: source,
    kind: 'pi.assistant',
    data: {},
    model: [
      {
        role: 'assistant',
        content: [{ type: 'text', text: 'Assistant answer' }],
        api: 'responses',
        provider: 'faux',
        model: 'faux-1',
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: 'stop',
        timestamp: 1_700_000_000_000,
      },
    ],
  }
  const { frame } = createTranscriptFrame(() => [entry, hostEntry])
  const view = renderSolid(() => (
    <ExtensionName value="threads">
      <ConversationScope value={source}>
        <Transcript value={frame}>
          <NoteRow core={null} entry={entry} />
          <ThreadedMessage core={<p>Assistant body</p>} entry={hostEntry} />
          <RepliesMark conversation={source} entry={customEntryId} />
          <RepliesMark conversation={source} entry={toolResultEntryId} />
          <SidebarThreads conversation={source} />
        </Transcript>
      </ConversationScope>
    </ExtensionName>
  ))
  await settle()
  server.of(ROOT)!.send('doc', {
    kind: OverviewDoc.kind,
    value: {
      conversations: {
        [postedThread]: { feature: 'Thread Composer' },
        20: { feature: 'Old Flow' },
        21: { feature: 'Release Flow' },
        22: { feature: 'Sub Thread' },
        24: { feature: 'Release Flow' },
      },
    },
  })
  flush()

  const card = view.querySelector(`[data-thread-posted="${postedEntryId}"] > div`)!
  expect(card.getAttribute('data-feature')).toBe('Thread Composer')
  expect(card.className).toContain(featureAccent('Thread Composer').card)
  expect(card.querySelector('[data-feature="Thread Composer"]')?.className).toContain(
    featureHue('Thread Composer'),
  )
  const hostCard = view.querySelector(`[data-thread-host="${assistantEntryId}"]`)!
  expect(hostCard.getAttribute('data-feature')).toBe('Release Flow')
  expect(hostCard.className).toContain(featureAccent('Release Flow').card)
  const reply = view.querySelector(
    `[data-thread-replies="${customEntryId}"] [data-thread="${ordinaryThread}"]`,
  )!
  expect(reply.getAttribute('data-feature')).toBe('Release Flow')
  expect(reply.querySelector('[data-feature="Release Flow"]')).not.toBeNull()
  const untagged = view.querySelector(`[data-thread="${assistantThread}"]`)!
  expect(untagged.hasAttribute('data-feature')).toBe(false)
  expect(untagged.querySelector('[data-feature]')).toBeNull()
  expect(untagged.querySelector('svg')?.getAttribute('class')).toContain('text-brand')

  const sidebar = (id: number) => view.querySelector(`[data-sidebar-thread="${id}"]`)!
  expect(sidebar(postedThread).querySelector('[data-feature]')?.textContent).toBe('Thread Composer')
  expect(sidebar(ordinaryThread).getAttribute('data-feature')).toBe('Release Flow')
  expect(sidebar(assistantThread).querySelector('[data-feature]')).toBeNull()

  harness.writes.length = 0
  sidebar(ordinaryThread).dispatchEvent(new MouseEvent('click', { bubbles: true }))
  await uiState.flush()
  expect(harness.writes).toContainEqual(
    expect.objectContaining({
      key: 'ext.threads.open',
      value: { [source]: ordinaryThread },
      who: 'person',
    }),
  )
})
