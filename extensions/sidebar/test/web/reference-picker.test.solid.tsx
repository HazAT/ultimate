import type { ConversationId, TaskId } from '@earendil-works/pi-durable'
import { settle } from '@ui-sdk/core/testing'
import { flush } from 'solid-js'
import { beforeEach, expect, it, vi } from 'vitest'
import { ROOT } from '@/sdk/solid'
import { parseConversationId, parseEntryId } from '../../../../lib/ids.shared.ts'
import { SOURCE_HEADER } from '../../../../shared/protocol.ts'
import type { UiUpdateRequest } from '../../../../shared/protocol.ts'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { Composer } from '../../../../web/src/app/composer.solid.tsx'
import { getDraft, setDraftText } from '../../../../web/src/app/drafts.ts'
import { registry, store, uiState } from '../../../../web/src/sdk/client.ts'
import { OverviewDoc } from '../../../conversations/refs.ts'
import { MessagesDoc } from '../../../messages/refs.ts'
import { RunsDoc, StandingDoc } from '../../../subagents/refs.ts'
import { ReferencePicker } from '../../reference-picker.solid.tsx'
import { Conversations } from '../../sidebar.solid.tsx'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  server: undefined as ReturnType<typeof fakeSubscriptions> | undefined,
  submits: [] as { path: string; text: string }[],
  aborts: [] as string[],
  uiWrites: [] as { key: string; value: unknown }[],
}))

vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = input as string
    if (path === '/api/ui') {
      const { ops } = JSON.parse(init!.body as string) as UiUpdateRequest
      for (const { key, value } of ops) harness.uiWrites.push({ key, value })
      return Response.json({ ok: true, rev: 1 })
    }
    if (path.endsWith('/submit')) {
      const body = JSON.parse(init!.body as string) as { text: string }
      harness.submits.push({ path, text: body.text })
      return Response.json({ submissionId: 1 })
    }
    if (path.endsWith('/abort')) {
      harness.aborts.push(path)
      return Response.json({ ok: true })
    }
    if (path === '/api/models')
      return Response.json({
        providers: [{ id: 'faux', name: 'Faux' }],
        models: [{ provider: 'faux', id: 'faux-1', name: 'Faux', available: true }],
      })
    if (path.endsWith('/workspaces/actions/repo')) return Response.json({ result: null })
    if (path.endsWith('/conversations/actions/activity')) return Response.json({ result: {} })
    const headers = new Headers(init?.headers)
    void headers.get(SOURCE_HEADER)
    return harness.server?.handle(path, init) ?? Response.json({ result: [] })
  }
  const { answerReadsWith } = await import('../../../../test/web/fake-source.ts')
  const pageFetch = answerReadsWith(fetch)
  const clientStore = createStore({
    eventSource: (url) => {
      const stream = new FakeSource(url)
      harness.sources.push(stream)
      return stream
    },
    fetch: pageFetch,
  })
  const api = createApi(clientStore, { fetch: pageFetch })
  return {
    store: clientStore,
    api,
    reads: createReads(api, clientStore),
    registry: createRegistry(),
    uiState: createUiState(api.updateUi),
  }
})

harness.server = fakeSubscriptions(harness.sources)

const ultimate = parseConversationId(47)
const runningBranch = parseConversationId(48652)
const idleBranch = parseConversationId(48600)
const subagent = parseConversationId(48653)

const sampleConversations = [
  { id: ROOT, title: 'History', busy: false },
  { id: ultimate, title: '@ultimate', label: 'agent', busy: false, inputAt: 10 },
  {
    id: runningBranch,
    title: 'Lander Integration',
    branchOf: { conversationId: ultimate, at: parseEntryId(1) },
    busy: true,
    inputAt: 20,
  },
  {
    id: idleBranch,
    title: 'Sidebar Polish',
    branchOf: { conversationId: ultimate, at: parseEntryId(2) },
    busy: false,
    inputAt: 30,
  },
  {
    id: subagent,
    title: 'Scout work',
    label: 'scout',
    parentConversationId: runningBranch,
    ownerTaskId: 1 as TaskId,
    busy: false,
    inputAt: 25,
  },
]

beforeEach(() => {
  harness.submits.length = 0
  harness.aborts.length = 0
  harness.uiWrites.length = 0
  setDraftText(getDraft(ultimate), '')
})

async function mountAll(onTestFinished: (cleanup: () => void) => void) {
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }))
  await registry.setLoaders({
    'extensions/sidebar/web.solid.tsx': async () => ({ default: { composer: ReferencePicker } }),
  })
  store.start()
  store.show(ultimate)
  onTestFinished(() => {
    store.stop()
    vi.unstubAllGlobals()
  })
  const stream = harness.sources.at(-1)!
  stream.open()
  stream.send('conversations', sampleConversations)
  const container = renderSolid(() => (
    <div>
      <Conversations />
      <Composer />
    </div>
  ))
  await settle()
  const root = harness.server!.of(ROOT)!
  root.send('doc', { kind: StandingDoc.kind, value: { ultimate } })
  root.send('doc', {
    kind: OverviewDoc.kind,
    value: {
      conversations: {
        [runningBranch]: { feature: 'Lander', runState: 'working' },
        [idleBranch]: { feature: 'Sidebar', runState: 'answered' },
      },
    },
  })
  root.send('doc', { kind: MessagesDoc.kind, value: { messages: [], next: 1 } })
  root.send('doc', { kind: RunsDoc.kind, value: {} })
  const shown = harness.server!.of(ultimate)
  shown?.send('view', {
    conversation: { id: ultimate },
    entries: [],
    docs: { 'pi.agent': { model: { provider: 'faux', modelId: 'faux-1' } } },
  })
  await store.refreshModels()
  flush()
  await settle()
  return { container, stream }
}

function typeInto(textarea: HTMLTextAreaElement, value: string, caret = value.length) {
  textarea.focus()
  textarea.setRangeText(value, 0, textarea.value.length, 'end')
  textarea.setSelectionRange(caret, caret)
  textarea.dispatchEvent(new Event('input', { bubbles: true }))
  flush()
}

it('opens on #, sorts running tasks first, filters, and inserts on Enter without sending', async ({
  onTestFinished,
}) => {
  const { container } = await mountAll(onTestFinished)
  const textarea = container.querySelector<HTMLTextAreaElement>('#composer-input')!

  typeInto(textarea, 'Check #')
  const picker = () => container.querySelector('[data-ui="reference-picker"]')
  expect(picker()).not.toBeNull()

  const options = () =>
    [...container.querySelectorAll<HTMLButtonElement>('[data-reference-option]')].map((el) =>
      Number(el.dataset.referenceOption),
    )
  expect(options()[0]).toBe(runningBranch)

  typeInto(textarea, 'Check #lan')
  expect(options()).toEqual([runningBranch])

  textarea.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
  )
  flush()
  expect(getDraft(ultimate).get().text).toBe(`Check #${runningBranch} `)
  expect(picker()).toBeNull()
  expect(harness.submits).toEqual([])
})

it('navigates with ArrowDown and inserts on Tab, and closes on Escape without aborting', async ({
  onTestFinished,
}) => {
  const { container } = await mountAll(onTestFinished)
  const textarea = container.querySelector<HTMLTextAreaElement>('#composer-input')!

  typeInto(textarea, '#')
  expect(container.querySelector('[data-ui="reference-picker"]')).not.toBeNull()

  textarea.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }),
  )
  flush()
  const highlighted = container.querySelector<HTMLButtonElement>(
    '[data-reference-option][data-highlighted="true"]',
  )!
  expect(Number(highlighted.dataset.referenceOption)).toBe(idleBranch)

  textarea.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }),
  )
  flush()
  expect(getDraft(ultimate).get().text).toBe(`#${idleBranch} `)

  typeInto(textarea, '#lan')
  expect(container.querySelector('[data-ui="reference-picker"]')).not.toBeNull()
  document.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
  )
  flush()
  expect(container.querySelector('[data-ui="reference-picker"]')).toBeNull()
  expect(harness.aborts).toEqual([])
})

it('leaves non-matching #numbers alone so Enter still sends', async ({ onTestFinished }) => {
  const { container } = await mountAll(onTestFinished)
  const textarea = container.querySelector<HTMLTextAreaElement>('#composer-input')!

  typeInto(textarea, 'See PR #999999')
  expect(container.querySelector('[data-ui="reference-picker"]')).toBeNull()

  textarea.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
  )
  await settle()
  expect(harness.submits).toEqual([
    { path: `/api/conversations/${ultimate}/submit`, text: 'See PR #999999' },
  ])
})

it('inserts conversation references on modifier-click of sidebar rows without switching', async ({
  onTestFinished,
}) => {
  const { container } = await mountAll(onTestFinished)
  const textarea = container.querySelector<HTMLTextAreaElement>('#composer-input')!
  const mod = /mac/i.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true }

  const flightButton = container.querySelector<HTMLButtonElement>(
    `button[data-in-flight="${runningBranch}"]`,
  )!
  expect(flightButton).not.toBeNull()

  flightButton.dispatchEvent(
    new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...mod }),
  )
  flush()
  expect(getDraft(ultimate).get().text).toBe(`#${runningBranch}`)
  expect(document.activeElement).toBe(textarea)
  expect(harness.uiWrites.filter((write) => write.key === 'shell.conversation')).toEqual([])

  const standingButton = container.querySelector<HTMLButtonElement>(
    '[data-standing="ultimate"] button',
  )!
  standingButton.dispatchEvent(
    new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...mod }),
  )
  flush()
  expect(getDraft(ultimate).get().text).toBe(`#${runningBranch} @ultimate`)

  const childButton = container.querySelector<HTMLButtonElement>(
    `[data-child-conversation="${subagent}"] button`,
  )!
  childButton.dispatchEvent(
    new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...mod }),
  )
  flush()
  expect(getDraft(ultimate).get().text).toBe(`#${runningBranch} @ultimate #${subagent}`)

  const regularClickTarget: ConversationId = idleBranch
  const idleButton = container.querySelector<HTMLButtonElement>(
    `button[data-in-flight="${regularClickTarget}"]`,
  )!
  idleButton.click()
  await settle()
  flush()
  expect(uiState.get('shell.conversation')).toBe(idleBranch)
})

it('closes the picker when Alt+Enter sends the draft past it', async ({ onTestFinished }) => {
  const { container } = await mountAll(onTestFinished)
  const textarea = container.querySelector<HTMLTextAreaElement>('#composer-input')!

  typeInto(textarea, 'check #lan')
  expect(container.querySelector('[data-ui="reference-picker"]')).not.toBeNull()

  textarea.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', altKey: true, bubbles: true, cancelable: true }),
  )
  await settle()
  flush()
  expect(harness.submits.map((submit) => submit.text)).toEqual(['check #lan'])
  expect(container.querySelector('[data-ui="reference-picker"]')).toBeNull()
})
