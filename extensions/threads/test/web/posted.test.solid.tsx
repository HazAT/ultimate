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

import { registry, store, uiState } from '../../../../web/src/sdk/client.ts'
import {
  ConversationScope,
  createTranscriptFrame,
  defineWebExtension,
  ExtensionName,
  Transcript,
} from '@/sdk/solid'
import { NoteEntry } from '../../entries.shared.ts'
import { NoteRow } from '../../note.solid.tsx'
import { RepliesMark } from '../../rows.solid.tsx'

const agent = createAgent()
const server = fakeSubscriptions(harness.sources)
harness.server = server
const source = parseConversationId(10)
const postedThread = parseConversationId(11)
const ordinaryThread = parseConversationId(12)
const ordinaryEntry = parseEntryId(100)
const postedEntryId = parseEntryId(101)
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
      forkOf: { conversationId: source, at: ordinaryEntry },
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
          <RepliesMark conversation={source} entry={ordinaryEntry} />
        </Transcript>
      </ConversationScope>
    </ExtensionName>
  ))
  await settle()
  flush()

  expect(view.querySelectorAll(`[data-thread-replies="${postedEntryId}"]`)).toHaveLength(1)
  expect(view.querySelector(`[data-thread-replies="${ordinaryEntry}"]`)?.textContent).toContain(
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
