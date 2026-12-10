import { settle } from '@ui-sdk/core/testing'
import { createAgent } from '@ui-sdk/solid/agent'
import { createRoot, createSignal, flush, For } from 'solid-js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { parseConversationId } from '../../lib/ids.shared.ts'
import { expectDistinctAgentNames } from './agent-names.ts'
import { FakeSource, fakeSubscriptions } from './fake-source.ts'
import { allowAgentNameCollisions, renderSolid } from './solid-dom-setup.ts'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  server: undefined as ReturnType<typeof fakeSubscriptions> | undefined,
  posts: [] as { path: string; body: unknown; source: string | null }[],
  failSubmit: false,
  holdSubmit: undefined as Promise<void> | undefined,
}))
vi.mock('../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../web/src/sdk/store.ts')
  const { createApi } = await import('../../web/src/sdk/api.ts')
  const { createReads } = await import('../../web/src/sdk/reads.ts')
  const { createRegistry } = await import('../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../web/src/sdk/ui-state.ts')
  const subscriptions = (harness.server = fakeSubscriptions(harness.sources))
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = input as string
    const answered = subscriptions.handle(path, init)
    if (answered) return answered
    if (path === '/api/models')
      return Response.json({ providers: [{ id: 'faux', name: 'Faux' }], models: [faux] })
    harness.posts.push({
      path,
      body: init?.body ? JSON.parse(init.body as string) : undefined,
      source: new Headers(init?.headers).get('x-ultimate-source'),
    })
    if (path.endsWith('/submit')) await harness.holdSubmit
    if (harness.failSubmit && path.endsWith('/submit'))
      return Response.json({ error: 'model offline' }, { status: 503 })
    return Response.json({ ok: true, submissionId: 1 })
  }
  const store = createStore({
    eventSource: (url) => {
      const source = new FakeSource(url)
      harness.sources.push(source)
      return source
    },
    fetch,
  })
  const api = createApi(store, { fetch })
  return {
    store,
    api,
    reads: createReads(api, store),
    registry: createRegistry(),
    uiState: createUiState(undefined),
  }
})

import { createDraft, fillComposer, getDraft, syncStoredDraft } from '../../web/src/app/drafts.ts'
import {
  sendingTab,
  storedFiles,
  storedImages,
  storeFiles,
  storeImages,
} from '../../web/src/app/draft-images.ts'
import { Composer } from '../../web/src/app/composer.solid.tsx'
import { Dock, StatusLine } from '../../web/src/app/shell.solid.tsx'
import { registry, store, uiState } from '../../web/src/sdk/client.ts'
import { Button } from '../../web/src/components/ui/button.solid.tsx'
import { ComposerRedirect, Dictation, provide, writingAs } from '../../web/src/sdk/solid.ts'
import type { ComposerTarget, SolidInboxProps } from '../../web/src/sdk/solid.ts'

const faux = { provider: 'faux', id: 'faux-1', available: true }
const agent = createAgent()

beforeEach(({ onTestFinished }) => {
  harness.sources.length = 0
  harness.posts.length = 0
  harness.failSubmit = false
  harness.holdSubmit = undefined
  localStorage.clear()
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
  store.start()
  onTestFinished(() => store.stop())
  harness.sources[0].open()
})
afterEach(() => vi.unstubAllGlobals())

async function show(
  id: number,
  docs: Record<string, unknown> = {},
  model = { provider: 'faux', modelId: 'faux-1' },
) {
  const conversation = parseConversationId(id)
  store.show(conversation)
  await settle()
  harness.server!.of(id)!.send('view', {
    conversation: { id: conversation },
    entries: [],
    docs: { 'pi.agent': { model }, ...docs },
  })
  await store.refreshModels()
  flush()
}

async function act(steps: { ref: string; action: string; args?: unknown[] }[]) {
  const result = await agent.act({ steps })
  await settle()
  flush()
  return result
}

const submits = () => harness.posts.filter((post) => post.path.endsWith('/submit'))

it('sends what an agent types as the agent’s, and clears the draft', async () => {
  await show(7)
  renderSolid(() => <Composer />)
  await settle()
  flush()
  expect(
    await act([
      { ref: 'Prompt for conversation #7', action: 'setValue', args: ['hello'] },
      { ref: 'Send prompt to conversation #7', action: 'press' },
    ]),
  ).toMatchObject({ ok: true })
  expect(submits()).toEqual([
    {
      path: '/api/conversations/7/submit',
      body: { text: 'hello', images: [] },
      source: 'agent',
    },
  ])
  expect(getDraft(7).get().text).toBe('')
  expect(localStorage.getItem('ultimate.draft.7')).toBeNull()
})

it('names a model its provider no longer lists, instead of asking for a login', async () => {
  // ultimate-v2, 2026-12-03: the gateway renamed gw/claude-code/opus; the composer said "Log in to gw" though the login
  // was fine, and the user could not tell the model was gone.
  await show(9, {}, { provider: 'faux', modelId: 'renamed-away' })
  const container = renderSolid(() => <Composer />)
  await settle()
  flush()
  expect(container.textContent).toContain('faux/renamed-away no longer exists. Pick a model.')
  expect(container.textContent).not.toContain('Log in to faux')
})

it('steers on Enter, queues a follow-up on Alt+Enter, cancels a queued input and stops the run', async () => {
  await show(8, {
    'pi.live': { run: { taskId: 2, inputs: [], turns: 0 } },
    'pi.inbox': { items: [{ id: 80, mode: 'followUp', content: 'queued later' }] },
  })
  const container = renderSolid(() => <Composer />)
  await settle()
  flush()
  const editor = container.querySelector<HTMLTextAreaElement>('#composer-input')!
  const type = async (text: string, keys: KeyboardEventInit) => {
    await act([{ ref: 'Prompt for conversation #8', action: 'setValue', args: [text] }])
    editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, ...keys }))
    await settle()
    flush()
  }
  await type('steer now', {})
  await type('after this', { altKey: true })
  expect(
    await act([
      { ref: 'Prompt for conversation #8', action: 'setValue', args: ['agent steer'] },
      { ref: 'Send prompt to conversation #8', action: 'press' },
    ]),
  ).toMatchObject({ ok: true })
  expect(submits().map(({ body, source }) => [body, source])).toEqual([
    [{ text: 'steer now', whenBusy: 'steer', images: [] }, 'person'],
    [{ text: 'after this', whenBusy: 'followUp', images: [] }, 'person'],
    [{ text: 'agent steer', whenBusy: 'steer', images: [] }, 'agent'],
  ])
  for (const ref of ['Cancel queued input 80: queued later', 'Stop the run in conversation #8']) {
    const before = harness.posts.length
    const result = await act([{ ref, action: 'press' }])
    expect(result.error?.message).toContain('Needs a person')
    expect(harness.posts).toHaveLength(before)
    container.querySelector<HTMLButtonElement>(`[aria-label="${ref}"]`)!.click()
  }
  expect(harness.posts.slice(-2)).toEqual([
    { path: '/api/conversations/8/inbox/80/cancel', body: {}, source: 'person' },
    { path: '/api/conversations/8/abort', body: {}, source: 'person' },
  ])
})

it('queues a follow-up from a long press on send', async () => {
  await show(9, { 'pi.live': { run: { taskId: 3, inputs: [], turns: 0 } } })
  const container = renderSolid(() => <Composer />)
  await settle()
  flush()
  await act([{ ref: 'Prompt for conversation #9', action: 'setValue', args: ['later'] }])
  const send = container.querySelector<HTMLButtonElement>(
    '[aria-label="Send prompt to conversation #9"]',
  )!
  const touch = {
    bubbles: true,
    cancelable: true,
    button: 0,
    isPrimary: true,
    pointerId: 1,
    pointerType: 'touch',
  }
  container.querySelector<HTMLTextAreaElement>('#composer-input')!.focus()
  vi.useFakeTimers()
  expect(send.dispatchEvent(new PointerEvent('pointerdown', touch))).toBe(false)
  vi.advanceTimersByTime(450)
  vi.useRealTimers()
  send.dispatchEvent(new PointerEvent('pointerup', touch))
  send.click()
  await settle()
  flush()
  expect(submits()).toEqual([])
  expect(document.activeElement?.id).toBe('composer-input')
  await expectDistinctAgentNames(agent)
  const items = document.querySelectorAll<HTMLElement>('[role="menu"][data-open] [role="menuitem"]')
  expect([...items].map((item) => item.textContent)).toEqual(['Steer now', 'Queue as follow-up'])
  items[1].click()
  await settle()
  flush()
  expect(submits().map(({ body, source }) => [body, source])).toEqual([
    [{ text: 'later', whenBusy: 'followUp', images: [] }, 'person'],
  ])
})

it('clears on Send, recovers an unconfirmed send on reload without doubling, and retires it once confirmed', async () => {
  await show(26)
  const container = renderSolid(() => <Composer />)
  await settle()
  flush()
  const editor = () => container.querySelector<HTMLTextAreaElement>('#composer-input')!
  const image = { data: 'cG5n', mimeType: 'image/png' }
  const file = {
    id: 'f1',
    name: 'notes.txt',
    size: '12 B',
    mimeType: 'text/plain',
    path: '/up/notes.txt',
  }
  const heldReload = Promise.withResolvers<void>()
  harness.holdSubmit = heldReload.promise
  await act([{ ref: 'Prompt for conversation #26', action: 'setValue', args: ['ship now'] }])
  getDraft(26).set({ images: [image], files: [file] })
  editor().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  flush()
  expect(getDraft(26).get()).toMatchObject({ text: '', images: [], files: [], sending: true })
  expect(editor().readOnly).toBe(false)
  await act([{ ref: 'Prompt for conversation #26', action: 'setValue', args: ['next thought'] }])

  const snapshot = Object.fromEntries(
    Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)!]),
  )
  expect(createDraft(26).get()).toMatchObject({
    text: 'ship now\nnext thought',
    images: [image],
    files: [file],
  })

  localStorage.clear()
  for (const [key, value] of Object.entries(snapshot)) localStorage.setItem(key, value)
  heldReload.resolve()
  await settle()
  flush()
  expect(getDraft(26).get()).toMatchObject({
    text: 'next thought',
    images: [],
    files: [],
    sending: false,
  })
  expect(createDraft(26).get()).toMatchObject({ text: 'next thought', images: [], files: [] })

  harness.holdSubmit = undefined
  editor().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await settle()
  flush()
  expect(createDraft(26).get()).toMatchObject({ text: '', images: [], files: [] })
})

it('restores only this tab’s draft on failure, keeping repeated lines and leaving another tab’s draft and attachments intact', async () => {
  await show(28)
  const container = renderSolid(() => <Composer />)
  await settle()
  flush()
  const editor = container.querySelector<HTMLTextAreaElement>('#composer-input')!
  const ownFile = {
    id: 'own-1',
    name: 'mine.txt',
    size: '8 B',
    mimeType: 'text/plain',
    path: '/up/mine.txt',
  }
  const siblingImage = { data: 'c2libGluZw==', mimeType: 'image/png' }
  const siblingFile = {
    id: 'sib-1',
    name: 'theirs.txt',
    size: '9 B',
    mimeType: 'text/plain',
    path: '/up/theirs.txt',
  }
  harness.failSubmit = true
  const held = Promise.withResolvers<void>()
  harness.holdSubmit = held.promise
  await act([{ ref: 'Prompt for conversation #28', action: 'setValue', args: ['yes'] }])
  getDraft(28).set({ files: [ownFile] })
  editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  flush()
  await act([{ ref: 'Prompt for conversation #28', action: 'setValue', args: ['yes'] }])
  localStorage.setItem('ultimate.draft.28', 'next detail')
  storeImages('ultimate.draft.28', [siblingImage])
  storeFiles('ultimate.draft.28', [siblingFile])

  held.resolve()
  await settle()
  flush()
  expect(getDraft(28).get()).toMatchObject({
    text: 'yes\nyes',
    images: [],
    files: [ownFile],
    error: 'model offline',
  })
  expect(localStorage.getItem('ultimate.draft.28')).toBe('next detail')
  expect(storedImages('ultimate.draft.28')).toEqual([siblingImage])
  expect(storedFiles('ultimate.draft.28')).toEqual([siblingFile])
})

it('preserves an unconfirmed send across storage-full and partial or corrupt storage writes', async () => {
  await show(29)
  const container = renderSolid(() => <Composer />)
  await settle()
  flush()
  const editor = container.querySelector<HTMLTextAreaElement>('#composer-input')!
  const image = { data: 'cG5n', mimeType: 'image/png' }
  const file = {
    id: 'f-full',
    name: 'plan.md',
    size: '24 B',
    mimeType: 'text/markdown',
    path: '/up/plan.md',
  }
  await act([{ ref: 'Prompt for conversation #29', action: 'setValue', args: ['keep me safe'] }])
  getDraft(29).set({ images: [image], files: [file] })

  const quota = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('quota', 'QuotaExceededError')
  })
  const held = Promise.withResolvers<void>()
  harness.holdSubmit = held.promise
  editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  flush()
  expect(getDraft(29).get()).toMatchObject({ text: '', images: [], files: [], sending: true })
  expect(createDraft(29).get()).toMatchObject({
    text: 'keep me safe',
    images: [image],
    files: [file],
  })

  held.resolve()
  await settle()
  flush()
  quota.mockRestore()
  expect(createDraft(29).get()).toMatchObject({ text: '', images: [], files: [] })

  localStorage.setItem(
    'ultimate.draft.30.sending',
    JSON.stringify([{ id: 's1', tab: sendingTab, text: 'once', images: [image], files: [file] }]),
  )
  localStorage.setItem('ultimate.draft.30', 'once')
  storeImages('ultimate.draft.30', [image])
  storeFiles('ultimate.draft.30', [file])
  expect(createDraft(30).get()).toMatchObject({
    text: 'once',
    images: [image],
    files: [file],
  })
  expect(localStorage.getItem('ultimate.draft.30.sending')).toBeNull()

  const otherTab = JSON.stringify([
    { id: 's2', tab: 'another-tab', text: 'theirs', images: [image], files: [] },
  ])
  localStorage.setItem('ultimate.draft.32', 'mine')
  localStorage.setItem('ultimate.draft.32.sending', otherTab)
  expect(createDraft(32).get()).toMatchObject({ text: 'mine', images: [], files: [] })
  expect(localStorage.getItem('ultimate.draft.32.sending')).toBe(otherTab)

  localStorage.setItem('ultimate.draft.31', 'survives')
  localStorage.setItem('ultimate.draft.31.sending', '{"id":"broken')
  localStorage.setItem('ultimate.draft.31.images', '[broken')
  localStorage.setItem('ultimate.draft.31.files', 'null')
  expect(createDraft(31).get()).toMatchObject({ text: 'survives', images: [], files: [] })

  localStorage.setItem(
    'ultimate.draft.33.sending',
    JSON.stringify([{ id: 's3', tab: sendingTab, text: 'held prompt', images: [], files: [] }]),
  )
  const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('quota', 'QuotaExceededError')
  })
  const recovered = createDraft(33)
  expect(recovered.get().text).toBe('held prompt')
  syncStoredDraft(recovered)
  expect(recovered.get().text).toBe('held prompt')
  full.mockRestore()
  expect(createDraft(33).get()).toMatchObject({ text: 'held prompt', images: [], files: [] })
})

it('withdraws a queued steer into the next steer, and restores both when the submit fails', async () => {
  await show(12, {
    'pi.live': { run: { taskId: 2, inputs: [], turns: 0 } },
    'pi.inbox': { items: [{ id: 120, mode: 'steer', content: 'first steer' }] },
  })
  const container = renderSolid(() => <Composer />)
  await settle()
  flush()
  harness.failSubmit = true
  await act([{ ref: 'Prompt for conversation #12', action: 'setValue', args: ['second steer'] }])
  container
    .querySelector('#composer-input')!
    .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await settle()
  flush()
  expect(harness.posts.map(({ path, body, source }) => [path, body, source])).toEqual([
    ['/api/conversations/12/inbox/120/cancel', {}, 'person'],
    [
      '/api/conversations/12/submit',
      { text: 'first steer\nsecond steer', whenBusy: 'steer', images: [] },
      'person',
    ],
  ])
  expect(getDraft(12).get()).toMatchObject({
    text: 'first steer\nsecond steer',
    error: 'model offline',
  })
})

it("leaves a person's queued steer to them when an agent sends or presses ↑ on their page", async () => {
  await show(13, {
    'pi.live': { run: { taskId: 2, inputs: [], turns: 0 } },
    'pi.inbox': { items: [{ id: 130, mode: 'steer', content: 'person steer' }] },
  })
  const container = renderSolid(() => <Composer />)
  await settle()
  flush()
  await act([
    { ref: 'Prompt for conversation #13', action: 'setValue', args: ['agent steer'] },
    { ref: 'Send prompt to conversation #13', action: 'press' },
  ])
  writingAs('agent', () =>
    container
      .querySelector('#composer-input')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })),
  )
  await settle()
  flush()
  expect(harness.posts.map(({ path, body, source }) => [path, body, source])).toEqual([
    [
      '/api/conversations/13/submit',
      { text: 'agent steer', whenBusy: 'steer', images: [] },
      'agent',
    ],
  ])
})

it("keeps an agent's queued message out of the user's steer and out of ↑", async () => {
  const agentMessage = {
    id: 230,
    mode: 'steer',
    content: 'Message from #5:\nbuild finished',
    entry: { kind: 'message', data: { from: 5 } },
  }
  await show(23, {
    'pi.live': { run: { taskId: 2, inputs: [], turns: 0 } },
    'pi.inbox': {
      items: [agentMessage, { id: 231, mode: 'followUp', content: 'my follow-up' }],
    },
  })
  const container = renderSolid(() => <Composer />)
  await settle()
  flush()
  await act([
    { ref: 'Prompt for conversation #23', action: 'setValue', args: ['my steer'] },
    { ref: 'Send prompt to conversation #23', action: 'press' },
  ])
  expect(harness.posts.map(({ path, body }) => [path, body])).toEqual([
    ['/api/conversations/23/submit', { text: 'my steer', whenBusy: 'steer', images: [] }],
  ])
  container
    .querySelector('#composer-input')!
    .dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }))
  await settle()
  flush()
  expect(harness.posts.at(-1)?.path).toBe('/api/conversations/23/inbox/231/cancel')
  expect(harness.posts.some(({ path }) => path.includes('/inbox/230/'))).toBe(false)
  expect(getDraft(23).get().text).toBe('my follow-up')
})

it('shows a draft another tab changed while the composer was away, and sends that text', async () => {
  await show(13)
  renderSolid(() => <Composer />)
  await settle()
  flush()
  await act([{ ref: 'Prompt for conversation #13', action: 'setValue', args: ['mine'] }])
  await show(14)
  localStorage.setItem('ultimate.draft.13', 'from the other tab')
  await show(13)
  await settle()
  flush()
  expect(document.querySelector<HTMLTextAreaElement>('#composer-input')!.value).toBe(
    'from the other tab',
  )
  await act([{ ref: 'Send prompt to conversation #13', action: 'press' }])
  expect(submits().map((post) => post.body)).toEqual([{ text: 'from the other tab', images: [] }])
})

it('leaves no live editor when a composer wrapper replaces the composer', async () => {
  await registry.setLoaders({
    '/extensions/dock/web.solid.tsx': async () => ({
      default: { composer: () => <div data-dock>docked</div> },
    }),
  })
  await show(15)
  const container = renderSolid(() => <Composer />)
  await settle()
  flush()
  expect(container.querySelector('[data-dock]')).not.toBeNull()
  expect(container.querySelector('#composer-input')).toBeNull()
  const drop = new Event('drop', { bubbles: true }) as DragEvent
  const image = new File(['x'], 'shot.png', { type: 'image/png' })
  Object.defineProperty(drop, 'dataTransfer', {
    value: { types: ['Files'], files: [image] },
  })
  document.body.dispatchEvent(drop)
  await settle()
  expect(getDraft(15).get().error).toBeUndefined()
  expect(getDraft(15).get().images).toEqual([])
  await registry.setLoaders({})
})

it('attaches no dropped file to the composer of a collapsed Dock, and reopens one live editor', async () => {
  allowAgentNameCollisions(
    'ui-sdk registers both TooltipTrigger and its Button',
    'Hide conversation',
  )
  await show(16)
  uiState.set('shell.dock.agent.right', { open: true })
  const container = renderSolid(() => (
    <Dock>
      <Composer />
    </Dock>
  ))
  await settle()
  flush()
  expect(container.querySelectorAll('[data-ui="composer"]')).toHaveLength(1)
  uiState.set('shell.dock.agent.right', { open: false })
  await settle()
  flush()
  expect(container.querySelector('[data-ui="composer"]')).toBeNull()
  const drop = new Event('drop', { bubbles: true }) as DragEvent
  Object.defineProperty(drop, 'dataTransfer', {
    value: { types: ['Files'], files: [new File(['x'], 'shot.png', { type: 'image/png' })] },
  })
  document.body.dispatchEvent(drop)
  await settle()
  expect(getDraft(16).get().images).toEqual([])
  uiState.set('shell.dock.agent.right', { open: true })
  await settle()
  flush()
  expect(container.querySelectorAll('[data-ui="composer"]')).toHaveLength(1)
  await act([
    { ref: 'Prompt for conversation #16', action: 'setValue', args: ['docked'] },
    { ref: 'Send prompt to conversation #16', action: 'press' },
  ])
  expect(submits().map((post) => [post.path, post.body])).toEqual([
    ['/api/conversations/16/submit', { text: 'docked', images: [] }],
  ])
})

it('keeps the queued row and its cancel when an inbox renderer throws', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await registry.setLoaders({
    '/extensions/broken/web.solid.tsx': async () => ({
      default: {
        inbox: () => {
          throw new Error('broken renderer')
        },
      },
    }),
  })
  await show(16, {
    'pi.live': { run: { taskId: 2, inputs: [], turns: 0 } },
    'pi.inbox': { items: [{ id: 160, mode: 'followUp', content: 'still here' }] },
  })
  const container = renderSolid(() => <Composer />)
  await settle()
  flush()
  expect(container.querySelector('[data-extension-error="broken"]')?.textContent).toContain(
    'broken renderer',
  )
  expect(container.textContent).toContain('still here')
  container
    .querySelector<HTMLButtonElement>('[aria-label="Cancel queued input 160: still here"]')!
    .click()
  expect(harness.posts.at(-1)?.path).toBe('/api/conversations/16/inbox/160/cancel')
  await registry.setLoaders({})
})

it('passes the core row to an inbox renderer', async () => {
  await registry.setLoaders({
    '/extensions/outside/web.solid.tsx': async () => ({
      default: {
        inbox: (props: SolidInboxProps) => (
          <div data-custom-inbox={props.item.id}>{props.core}</div>
        ),
      },
    }),
  })
  await show(11, {
    'pi.live': { run: { taskId: 2, inputs: [], turns: 0 } },
    'pi.inbox': { items: [{ id: 110, mode: 'steer', content: 'queued steer' }] },
  })
  const container = renderSolid(() => <Composer />)
  await settle()
  flush()
  const row = container.querySelector('[data-custom-inbox="110"]')
  expect(row?.textContent).toContain('queued steer')
  expect(row?.querySelector('[aria-label^="Cancel queued input 110"]')).not.toBeNull()
  await registry.setLoaders({})
})

it('keeps a typed draft per conversation across a switch', async () => {
  await show(9)
  const container = renderSolid(() => <Composer />)
  await settle()
  flush()
  await act([{ ref: 'Prompt for conversation #9', action: 'setValue', args: ['half a thought'] }])
  expect(localStorage.getItem('ultimate.draft.9')).toBe('half a thought')
  await show(10)
  expect(container.querySelector<HTMLTextAreaElement>('#composer-input')!.value).toBe('')
  await show(9)
  expect(container.querySelector<HTMLTextAreaElement>('#composer-input')!.value).toBe(
    'half a thought',
  )
})

it('moves the phone status into the status line when both mount together', async () => {
  await registry.setLoaders({
    '/extensions/state/web.solid.tsx': async () => ({
      default: { slots: { 'composer.status': () => <span data-status>ready</span> } },
    }),
  })
  await show(19)
  const container = renderSolid(() => (
    <>
      <Composer />
      <For each={[0]}>{() => <StatusLine />}</For>
    </>
  ))
  await settle()
  flush()
  expect(container.querySelector('[data-ui="status-line"] [data-status]')?.textContent).toBe(
    'ready',
  )
  await registry.setLoaders({})
})

it('a composer with its own draft key sends there, keeps the conversation draft apart and keeps a cancelled send', async () => {
  await show(19, { 'pi.live': { run: { taskId: 2, inputs: [], turns: 0 } } })
  getDraft(19).set({ text: 'for @ultimate' })
  const sent: string[] = []
  let refuse = false
  const target: ComposerTarget = {
    placeholder: 'cold',
    draft: 'cold-test',
    send: async (text) => {
      if (refuse) throw new Error('ended')
      sent.push(text)
    },
  }
  const container = renderSolid(() => (
    <ComposerRedirect value={() => target}>
      <Composer dock />
    </ComposerRedirect>
  ))
  await settle()
  flush()
  expect(container.querySelector('[aria-label^="Stop the run"]')).toBeNull()
  expect(container.querySelector('[data-composer-target="draft"]')).not.toBeNull()
  await act([
    { ref: 'Prompt for the new conversation', action: 'setValue', args: ['before talking'] },
    { ref: 'Send prompt to the new conversation', action: 'press' },
  ])
  expect(sent).toEqual(['before talking'])
  expect(getDraft('cold-test').get().text).toBe('')
  expect(getDraft(19).get().text).toBe('for @ultimate')
  expect(submits()).toEqual([])
  refuse = true
  await act([
    { ref: 'Prompt for the new conversation', action: 'setValue', args: ['kept'] },
    { ref: 'Send prompt to the new conversation', action: 'press' },
  ])
  expect(getDraft('cold-test').get().text).toBe('kept')
})

it('dictation fills the box it was pressed in and lights only that box’s hairline', async () => {
  await registry.setLoaders({
    '/extensions/dictate/web.solid.tsx': async () => ({
      default: {
        provides: [
          provide(Dictation, (props) => (
            <Button
              aria-label={`Dictate into ${props.name}`}
              onClick={() => {
                props.level(0.5)
                props.insert('spoken words')
              }}
            >
              mic
            </Button>
          )),
        ],
      },
    }),
  })
  await show(21)
  fillComposer(21, 'for the conversation')
  const target: ComposerTarget = {
    placeholder: 'cold',
    draft: 'dictation-test',
    send: async () => {},
  }
  const container = renderSolid(() => (
    <>
      <Composer />
      <ComposerRedirect value={() => target}>
        <Composer dock />
      </ComposerRedirect>
    </>
  ))
  await settle()
  flush()
  await expectDistinctAgentNames(agent)
  expect(await act([{ ref: 'Dictate into the new conversation', action: 'press' }])).toMatchObject({
    ok: true,
  })
  expect(getDraft('dictation-test').get().text).toBe('spoken words')
  expect(getDraft(21).get().text).toBe('for the conversation')
  expect(
    [...container.querySelectorAll('[data-ui="prompt-box"]')].map((box) =>
      box.getAttribute('data-signal'),
    ),
  ).toEqual(['idle', 'listening'])
  await registry.setLoaders({})
})

it('a transcript that arrives after the box switched drafts lands in the draft it was dictated for', async () => {
  let later: ((text: string) => void) | undefined
  await registry.setLoaders({
    '/extensions/dictate/web.solid.tsx': async () => ({
      default: {
        provides: [
          provide(Dictation, (props) => (
            <Button
              aria-label={`Dictate into ${props.name}`}
              onClick={() => {
                later = props.insert
              }}
            >
              mic
            </Button>
          )),
        ],
      },
    }),
  })
  await show(22)
  const [key, setKey] = createRoot(() => createSignal('dictated-a'))
  const target = (): ComposerTarget => ({ placeholder: 'cold', draft: key(), send: async () => {} })
  renderSolid(() => (
    <ComposerRedirect value={target}>
      <Composer dock />
    </ComposerRedirect>
  ))
  await settle()
  flush()
  await act([{ ref: 'Dictate into the new conversation', action: 'press' }])
  setKey('dictated-b')
  flush()
  later!('late words')
  expect(getDraft('dictated-a').get().text).toBe('late words')
  expect(getDraft('dictated-b').get().text).toBe('')
  await registry.setLoaders({})
})
