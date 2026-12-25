import type { JsonValue } from '@earendil-works/chord/json'
import { settle } from '@ui-sdk/core/testing'
import { flush, Show } from 'solid-js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { parseConversationId, parseEntryId } from '../../../../lib/ids.shared.ts'
import { UI_REVISION } from '../../../../shared/protocol.ts'
import type { UiUpdateRequest } from '../../../../shared/protocol.ts'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  server: undefined as ReturnType<typeof fakeSubscriptions> | undefined,
  writes: [] as UiUpdateRequest['ops'],
  stored: {} as Record<string, JsonValue>,
  rev: 0,
  conclude: vi.fn<(body: unknown) => Response>(),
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
    if (path === '/api/extensions/conversations/actions/conclude')
      return harness.conclude(JSON.parse(init!.body as string))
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
    uiState: createUiState(async ({ ops }) => {
      harness.writes.push(...ops)
      storeUi(Object.fromEntries(ops.map(({ key, value }) => [key, value!])))
      return { ok: true, rev: harness.rev }
    }),
  }
})

import { shellKeys } from '../../../../web/src/sdk/actions.ts'
import { registry, store, uiState } from '../../../../web/src/sdk/client.ts'
import { ExtensionName, usePanels } from '@/sdk/solid'
import { SidebarThreads } from '../../rows.solid.tsx'
import threadsWeb from '../../web.solid.tsx'

const server = fakeSubscriptions(harness.sources)
harness.server = server
const source = parseConversationId(2)
const first = parseConversationId(6)
const second = parseConversationId(7)
const branch = parseConversationId(8)
const at = parseEntryId(1)
const stream = () => harness.sources.at(-1)!

function storeUi(values: Record<string, JsonValue>) {
  Object.assign(harness.stored, values)
  uiState.receive({ ...harness.stored, [UI_REVISION]: ++harness.rev })
}

function list({ busy, withBranch }: { busy: boolean; withBranch: boolean }) {
  stream().send('conversations', [
    { id: source, busy: false, title: '@ultimate', label: 'agent' },
    ...[first, second].map((id) => ({
      id,
      busy: busy && id === first,
      title: `Thread ${id}`,
      label: 'thread',
      inputAt: 100 - id,
      forkOf: { conversationId: source, at },
      branchOf: { conversationId: source, at },
    })),
    ...(withBranch
      ? [
          {
            id: branch,
            busy: false,
            title: 'Branch',
            label: 'coordinator',
            branchOf: { conversationId: first, at },
          },
        ]
      : []),
  ])
  flush()
}

const settled = async () => {
  await settle()
  await uiState.flush()
  await settle()
  flush()
}

function PanelProbe() {
  const panels = usePanels()
  return (
    <Show when={panels.open()}>
      <div data-panel-open />
    </Show>
  )
}

async function mount() {
  const view = renderSolid(() => (
    <ExtensionName value="threads">
      <SidebarThreads conversation={source} />
      <PanelProbe />
    </ExtensionName>
  ))
  await settled()
  const button = (label: string) =>
    document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)
  return {
    panel: () => view.querySelector('[data-panel-open]'),
    row: (id: number) => button(`Open thread #${id} of #${source}`),
    conclude: (id: number) => button(`Conclude thread #${id}`),
    dialog: () => document.querySelector<HTMLElement>('[role="dialog"]'),
    inDialog: (text: string) =>
      [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((item) =>
        item.textContent?.startsWith(text),
      )!,
  }
}

beforeEach(async () => {
  harness.writes.length = 0
  harness.conclude.mockReset()
  harness.conclude.mockImplementation(() => {
    storeUi({ 'ext.conversations.concluded': [first] })
    return Response.json({ result: {} })
  })
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
  await registry.setLoaders({
    'extensions/threads/web.solid.tsx': async () => ({ default: threadsWeb }),
  })
  uiState.restarted()
  harness.stored = {}
  harness.rev = 0
  storeUi({
    [shellKeys.panelOpen]: true,
    [shellKeys.panel]: 'threads',
    'ext.threads.open': { [source]: first },
  })
  store.start()
  stream().open()
  list({ busy: false, withBranch: false })
  store.show(source)
  await settle()
  server.of(source)?.send('view', { conversation: { id: source }, entries: [], docs: {} })
  flush()
})

afterEach(async () => {
  await uiState.flush()
  store.stop()
  vi.unstubAllGlobals()
})

it('concludes an idle thread with one click, closes its panel and focuses the next row', async () => {
  const { panel, row, conclude, dialog } = await mount()
  expect(row(first)!.contains(conclude(first))).toBe(false)
  expect(panel()).not.toBeNull()

  conclude(first)!.focus()
  conclude(first)!.click()
  await settled()

  expect(harness.conclude).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ args: { ids: [first] } }),
  )
  expect(dialog()).toBeNull()
  expect(row(first)).toBeNull()
  expect(panel()).toBeNull()
  expect(document.activeElement).toBe(row(second))
  expect(harness.writes.map(({ key, value, who }) => ({ key, value, who }))).toEqual([
    { key: shellKeys.panelOpen, value: false, who: 'person' },
    { key: 'ext.threads.open', value: {}, who: 'person' },
  ])
})

it('asks before concluding a busy thread, and Cancel keeps it', async () => {
  const { row, conclude, dialog, inDialog } = await mount()
  list({ busy: true, withBranch: true })
  conclude(first)!.focus()
  conclude(first)!.click()
  await settled()
  expect(dialog()!.textContent).toContain('Concluding stops it')
  expect(dialog()!.textContent).toContain(`carry on and report to #${source}`)

  inDialog('Cancel').click()
  await settled()
  expect(dialog()).toBeNull()
  expect(harness.conclude).not.toHaveBeenCalled()
  expect(harness.writes).toEqual([])
  expect(document.activeElement).toBe(row(first))

  conclude(first)!.click()
  await settled()
  inDialog('Conclude').click()
  await settled()
  expect(harness.conclude).toHaveBeenCalledOnce()
  expect(row(first)).toBeNull()
  expect(document.activeElement).toBe(row(second))
})

it('keeps the thread and its panel and notifies when concluding fails', async () => {
  harness.conclude.mockImplementation(() => Response.json({ error: 'refused' }, { status: 500 }))
  const { panel, row, conclude } = await mount()
  conclude(first)!.click()
  await settled()
  expect(row(first)).not.toBeNull()
  expect(panel()).not.toBeNull()
  expect(JSON.stringify(store.getState())).toContain('refused')
})
