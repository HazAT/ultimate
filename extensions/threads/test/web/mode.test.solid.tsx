import type { EntryRecord } from '@earendil-works/pi-durable'
import { settle } from '@ui-sdk/core/testing'
import { createAgent } from '@ui-sdk/solid/agent'
import { flush, For, useContext } from 'solid-js'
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
  calls: [] as string[],
  write: vi.fn<UiWrite>(),
  startAction:
    vi.fn<(body: { args: { source: number; text: string; images?: unknown[] } }) => Response>(),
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
    if (path === '/api/extensions/threads/actions/start') {
      const body = JSON.parse(init!.body as string) as {
        args: { source: number; text: string; images?: unknown[] }
      }
      return harness.startAction(body)
    }
    if (path === '/api/models')
      return Response.json({
        providers: [],
        models: ['atlas', 'orion'].map((id) => ({
          provider: 'faux',
          id,
          name: id,
          contextWindow: 1000,
          maxTokens: 100,
          available: true,
          reasoning: false,
          thinkingLevels: ['off'],
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        })),
      })
    if (path === '/api/extensions/models/actions/families')
      return Response.json({
        result: {
          families: [{ name: 'Review', model: 'faux/orion', color: 'blue' }],
        },
      })
    harness.calls.push(path)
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
  ComposerRedirect,
  createTranscriptFrame,
  defineWebExtension,
  ExtensionName,
  openPanel,
  Transcript,
  usePanels,
  writingAs,
} from '@/sdk/solid'
import type { ComposerTarget } from '@/sdk/solid'
import { ModelControl } from '../../../models/toolbar.solid.tsx'
import threadsWeb from '../../web.solid.tsx'

const agent = createAgent()
const server = fakeSubscriptions(harness.sources)
harness.server = server

const ultimate = parseConversationId(2)
const standing = parseConversationId(3)
const coordinator = parseConversationId(4)
const lander = parseConversationId(5)
const thread = parseConversationId(6)
const worker = parseConversationId(7)
const unlabeled = parseConversationId(8)
const createdThread = parseConversationId(99)

const stream = () => harness.sources.at(-1)!
const ModeToggle = (() => {
  const entry = threadsWeb.slots!['composer.top']
  const item = Array.isArray(entry) ? entry[0] : entry
  return typeof item === 'function' ? item : item.component
})()
const ThreadComposer = threadsWeb.composer!
const ThreadAction = threadsWeb.messageActions![0]
const modeCommand = threadsWeb.commands!.find((command) => command.id === 'threads.mode')!

function messageEntry(
  conversationId: ReturnType<typeof parseConversationId>,
  id: number,
): EntryRecord {
  return {
    id: parseEntryId(id),
    conversationId,
    kind: 'pi.user',
    data: {},
    model: [{ role: 'user', content: 'hello', timestamp: 1_700_000_000_000 }],
  }
}

async function show(id: ReturnType<typeof parseConversationId>) {
  store.show(id)
  await settle()
  server.of(id)?.send('view', {
    conversation: { id },
    entries: [],
    docs: {},
  })
  flush()
}

let rev = 0

beforeEach(async () => {
  harness.writes.length = 0
  harness.calls.length = 0
  rev = 0
  harness.write.mockReset()
  harness.write.mockImplementation(async ({ ops }) => {
    harness.writes.push(...ops)
    return { ok: true, rev: ++rev }
  })
  harness.startAction.mockReset()
  harness.startAction.mockImplementation(() => Response.json({ result: { id: createdThread } }))
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
  await registry.setLoaders({
    'extensions/diff/web.solid.tsx': async () => ({
      default: defineWebExtension({
        panels: [{ id: 'diff', title: 'Diff', order: 0, component: () => null }],
      }),
    }),
    'extensions/tasks/web.solid.tsx': async () => ({
      default: defineWebExtension({
        panels: [{ id: 'tasks', title: 'Tasks', order: 1, component: () => null }],
      }),
    }),
    'extensions/threads/web.solid.tsx': async () => ({ default: threadsWeb }),
  })
  uiState.restarted()
  uiState.receive({ [UI_REVISION]: rev })
  store.start()
  stream().open()
  stream().send('conversations', [
    { id: ultimate, busy: false, title: '@ultimate', label: 'agent' },
    { id: standing, busy: false, title: '@cloudflare', label: 'agent' },
    {
      id: coordinator,
      busy: false,
      title: 'Feature branch',
      label: 'coordinator',
    },
    { id: lander, busy: false, title: '@lander', label: 'lander' },
    { id: thread, busy: false, title: 'Side thread', label: 'thread' },
    { id: worker, busy: false, title: 'Worker task', label: 'worker' },
    { id: unlabeled, busy: false, title: 'Plain conversation' },
  ])
  await show(ultimate)
})

afterEach(async () => {
  await uiState.flush()
  store.stop()
  vi.unstubAllGlobals()
})

it('keeps Start conversations in a thread sticky across sends, records writer attribution, and reverts on rejected writes', async () => {
  let activeTarget: (() => ComposerTarget | undefined) | undefined
  function Probe() {
    activeTarget = useContext(ComposerRedirect)
    return <div data-ui="prompt-box" />
  }
  const view = renderSolid(() => (
    <ExtensionName value="threads">
      <ModeToggle />
      <ThreadComposer core={<Probe />} />
    </ExtensionName>
  ))
  await settle()
  flush()

  const toggle = view.querySelector<HTMLButtonElement>(
    'button[aria-label="Start conversations in a thread"]',
  )!
  expect(toggle).not.toBeNull()
  expect(toggle.textContent).toContain('Start conversations in a thread')
  expect(toggle.getAttribute('aria-pressed')).toBe('false')
  expect(activeTarget?.()).toBeUndefined()

  harness.write.mockRejectedValueOnce(new Error('denied'))
  toggle.click()
  await uiState.flush()
  flush()
  expect(toggle.getAttribute('aria-pressed')).toBe('false')

  harness.writes.length = 0
  toggle.click()
  await uiState.flush()
  flush()
  expect(toggle.getAttribute('aria-pressed')).toBe('true')
  expect(harness.writes).toContainEqual(
    expect.objectContaining({
      key: 'ext.threads.mode',
      value: { [ultimate]: 'thread' },
      who: 'person',
    }),
  )
  expect(view.querySelector('[data-thread-mode]')).not.toBeNull()
  expect(activeTarget?.()?.placeholder).toBe('Start a new thread…')

  harness.writes.length = 0
  await writingAs('person', () => activeTarget!()!.send('first threaded question', []))
  await uiState.flush()
  flush()
  expect(harness.startAction).toHaveBeenCalledWith(
    expect.objectContaining({
      args: { source: ultimate, text: 'first threaded question', images: [] },
    }),
  )
  expect(toggle.getAttribute('aria-pressed')).toBe('true')
  expect(view.querySelector('[data-thread-mode]')).not.toBeNull()
  expect(harness.writes.some((op) => op.key === 'ext.threads.mode')).toBe(false)
  expect(harness.writes).toContainEqual(
    expect.objectContaining({
      key: 'ext.threads.open',
      value: { [ultimate]: createdThread },
      who: 'person',
    }),
  )

  harness.writes.length = 0
  harness.startAction.mockImplementationOnce(() =>
    Response.json({ error: 'failed to start' }, { status: 500 }),
  )
  await expect(
    writingAs('person', () => activeTarget!()!.send('should fail cleanly', [])),
  ).rejects.toThrow('failed to start')
  await uiState.flush()
  flush()
  expect(toggle.getAttribute('aria-pressed')).toBe('true')
  expect(harness.writes).toEqual([])

  harness.writes.length = 0
  const agentToggle = agent
    .snapshot()
    .find((row) => !row.offPage && row.label === 'Start conversations in a thread')
  expect(agentToggle).toBeDefined()
  expect(
    await agent.act({
      steps: [{ ref: agentToggle!.ref, action: 'setPressed', args: [false] }],
    }),
  ).toMatchObject({
    ok: true,
  })
  await uiState.flush()
  flush()
  expect(toggle.getAttribute('aria-pressed')).toBe('false')
  expect(harness.writes).toContainEqual(
    expect.objectContaining({
      key: 'ext.threads.mode',
      value: {},
      who: 'agent',
    }),
  )
})

it('gates ModeToggle, ThreadComposer, Tab command, and ThreadAction strictly to label === agent', async () => {
  let activeTarget: (() => ComposerTarget | undefined) | undefined
  function Probe() {
    activeTarget = useContext(ComposerRedirect)
    return <div data-ui="prompt-box" />
  }
  const entries = [
    messageEntry(ultimate, 101),
    messageEntry(standing, 102),
    messageEntry(coordinator, 103),
    messageEntry(lander, 104),
    messageEntry(thread, 105),
    messageEntry(worker, 106),
    messageEntry(unlabeled, 107),
  ]
  const { frame } = createTranscriptFrame(() => entries)
  const view = renderSolid(() => (
    <ExtensionName value="threads">
      <ModeToggle />
      <ThreadComposer core={<Probe />} />
      <Transcript value={frame}>
        <For each={entries}>{(entry) => <ThreadAction entry={entry} text="hello" />}</For>
      </Transcript>
    </ExtensionName>
  ))
  await settle()
  flush()

  expect(view.querySelector('[data-thread-action="101"]')).not.toBeNull()
  expect(view.querySelector('[data-thread-action="102"]')).not.toBeNull()
  expect(view.querySelector('[data-thread-action="103"]')).toBeNull()
  expect(view.querySelector('[data-thread-action="104"]')).toBeNull()
  expect(view.querySelector('[data-thread-action="105"]')).toBeNull()
  expect(view.querySelector('[data-thread-action="106"]')).toBeNull()
  expect(view.querySelector('[data-thread-action="107"]')).toBeNull()

  const whenContext = (id: ReturnType<typeof parseConversationId>) =>
    ({ conversationId: id }) as Parameters<NonNullable<typeof modeCommand.when>>[0]

  for (const allowedId of [ultimate, standing]) {
    await show(allowedId)
    expect(
      view.querySelector('button[aria-label="Start conversations in a thread"]'),
    ).not.toBeNull()
    expect(modeCommand.when!(whenContext(allowedId))).toBe(true)
  }

  uiState.receive({
    [UI_REVISION]: ++rev,
    'ext.threads.mode': {
      [coordinator]: 'thread',
      [lander]: 'thread',
      [thread]: 'thread',
      [worker]: 'thread',
      [unlabeled]: 'thread',
    },
  })
  flush()

  for (const blockedId of [coordinator, lander, thread, worker, unlabeled]) {
    await show(blockedId)
    expect(view.querySelector('button[aria-label="Start conversations in a thread"]')).toBeNull()
    expect(view.querySelector('[data-thread-mode]')).toBeNull()
    expect(activeTarget?.()).toBeUndefined()
    expect(modeCommand.when!(whenContext(blockedId))).toBe(false)
  }

  await show(ultimate)
  expect(
    view
      .querySelector('button[aria-label="Start conversations in a thread"]')
      ?.getAttribute('aria-pressed'),
  ).toBe('false')
  await writingAs('person', () => modeCommand.run(whenContext(ultimate)))
  await uiState.flush()
  flush()
  expect(
    view
      .querySelector('button[aria-label="Start conversations in a thread"]')
      ?.getAttribute('aria-pressed'),
  ).toBe('true')
})

it('falls back to the first tab when switching from @ultimate with Thread open to a coordinator, while keeping legacy threaded conversations openable', async () => {
  const legacyCoordinator = parseConversationId(20)
  const legacyThread = parseConversationId(21)
  stream().send('conversations', [
    { id: ultimate, busy: false, title: '@ultimate', label: 'agent' },
    {
      id: coordinator,
      busy: false,
      title: 'Feature branch',
      label: 'coordinator',
    },
    {
      id: legacyCoordinator,
      busy: false,
      title: 'Older branch',
      label: 'coordinator',
    },
    {
      id: legacyThread,
      busy: false,
      title: 'Existing thread',
      label: 'thread',
      forkOf: { conversationId: legacyCoordinator, at: parseEntryId(1) },
    },
  ])
  flush()

  function PanelProbe() {
    const panels = usePanels()
    return (
      <div
        data-active-panel={panels.active()?.id ?? ''}
        data-panel-tabs={panels
          .tabs()
          .map((panel) => panel.id)
          .join(',')}
      />
    )
  }

  const view = renderSolid(() => (
    <ExtensionName value="threads">
      <PanelProbe />
    </ExtensionName>
  ))
  await settle()
  flush()

  writingAs('person', () => openPanel('threads'))
  await uiState.flush()
  flush()

  const probe = () => view.querySelector('[data-active-panel]')!
  expect(probe().getAttribute('data-active-panel')).toBe('threads')
  expect(probe().getAttribute('data-panel-tabs')).toBe('diff,threads,tasks')

  await show(coordinator)
  expect(probe().getAttribute('data-active-panel')).toBe('diff')
  expect(probe().getAttribute('data-panel-tabs')).toBe('diff,tasks')

  await show(ultimate)
  expect(probe().getAttribute('data-active-panel')).toBe('threads')
  expect(probe().getAttribute('data-panel-tabs')).toBe('diff,threads,tasks')

  await show(legacyCoordinator)
  expect(probe().getAttribute('data-active-panel')).toBe('threads')
  expect(probe().getAttribute('data-panel-tabs')).toBe('diff,threads,tasks')
})

it('sends the family picked in the model chip with the thread and never configures the source', async () => {
  let activeTarget: (() => ComposerTarget | undefined) | undefined
  function Probe() {
    activeTarget = useContext(ComposerRedirect)
    return (
      <div data-ui="prompt-box">
        <ModelControl />
      </div>
    )
  }
  const view = renderSolid(() => (
    <ExtensionName value="threads">
      <ModeToggle />
      <ThreadComposer core={<Probe />} />
    </ExtensionName>
  ))
  await settle()
  flush()
  server.of(ultimate)?.send('doc', { kind: 'models.family', value: null })
  server.of(ultimate)?.send('view', {
    conversation: { id: ultimate },
    entries: [],
    docs: {
      'pi.agent': {
        model: { provider: 'faux', modelId: 'atlas' },
        thinkingLevel: 'off',
      },
    },
  })
  await settle()
  view
    .querySelector<HTMLButtonElement>('button[aria-label="Start conversations in a thread"]')!
    .click()
  await uiState.flush()
  await settle()
  flush()
  await store.refreshModels()
  await settle()
  harness.calls.length = 0

  const find = (label: RegExp) =>
    agent.snapshot().find((item) => !item.offPage && label.test(item.label ?? ''))!
  await agent.act({
    steps: [{ ref: find(/model/i).ref, action: 'setOpen', args: [true] }],
  })
  await agent.act({
    steps: [{ ref: find(/^Review family$/).ref, action: 'press' }],
  })
  await settle()
  flush()
  expect(
    view.querySelector('[aria-label$="model" i], [aria-label="Model and thinking"]')?.textContent,
  ).toContain('Review')

  await writingAs('person', () => activeTarget!()!.send('which model?', []))
  expect(harness.startAction).toHaveBeenCalledWith(
    expect.objectContaining({
      args: {
        source: ultimate,
        text: 'which model?',
        images: [],
        model: { provider: 'faux', modelId: 'orion' },
        family: 'Review',
      },
    }),
  )
  expect(harness.calls.filter((path) => /\/(configure|setFamily)$/.test(path))).toEqual([])
})
