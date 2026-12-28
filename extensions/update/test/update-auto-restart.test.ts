import { mkdir, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import { afterEach, expect, it, vi } from 'vitest'
import { exec } from '../../../lib/exec.ts'
import { readJson, writeJson } from '../../../lib/json-file.ts'
import { userSettingsPath } from '../../../lib/settings.ts'
import type { ActionContext } from '../../../server/actions.ts'
import type { ExtensionHost } from '../../../server/extensions.ts'
import { DRAIN_TIMED_OUT, RESTART_ABORTED } from '../../../shared/protocol.ts'
import { removeTemp, temp } from '../../../test/helpers.ts'
import { AutomationsApi } from '../../automations/api.ts'
import { BackgroundGroups, PendingWork } from '../../coding-tools/api.ts'
import { Answered, Overview } from '../../conversations/api.ts'
import { InstanceApi } from '../../instance/api.ts'
import { PauseApi } from '../../pause/api.ts'
import { WorkspacesApi } from '../../workspaces/api.ts'
import update, {
  actions,
  AUTO_RESTART_PAUSE,
  AUTO_RESTART_SETTLE_MS,
  canAutoRestart,
  TICK,
} from '../server.ts'

vi.mock('../../../lib/exec.ts', () => ({ exec: vi.fn<typeof exec>() }))

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.resetAllMocks()
})

const workspaces = Symbol('workspaces')

async function fixture() {
  vi.stubEnv('ULTIMATE_INSTANCE_OWNER', undefined)
  const root = await temp('ultimate-update-auto-restart-')
  const project = join(root, 'project')
  const installed = join(root, 'node_modules/.pnpm/lock.yaml')
  await mkdir(join(root, '.git'))
  await mkdir(project)
  await mkdir(join(root, 'node_modules/.pnpm'), { recursive: true })
  await writeFile(join(root, '.git/FETCH_HEAD'), '')
  const settings = userSettingsPath(root)
  await writeJson(settings, { update: { channel: 'nightly' } })
  const activity = {
    paused: false,
    conversations: [] as { busy: boolean; inputAt?: number; answerAt?: number }[],
    previews: [] as object[],
  }
  const clone = { head: 'head', stale: true }
  const docs = new Map<unknown, unknown>()
  const resources = new Map<string, unknown>()
  const commitObservers = new Set<(publication: { seq: number; changes: unknown[] }) => void>()
  const opens: Promise<void>[] = []
  const react =
    vi.fn<
      (
        key: string,
        events: unknown[],
        handler: () => Promise<void>,
        options: { from: string },
      ) => void
    >()
  const closers: (() => Promise<void>)[] = []
  const close = async () => {
    await Promise.all(opens.splice(0))
    for (const closer of closers.splice(0)) await closer()
  }
  cleanups.push(async () => {
    await close()
    await removeTemp(root)
  })
  vi.mocked(exec).mockImplementation(async (_command, [op, arg, path] = []) => {
    const stdout = (() => {
      if (op === 'rev-parse' && arg === '--git-path') return join(root, '.git', path)
      if (op === 'rev-parse' && arg === 'HEAD') return clone.head
      if (op === 'symbolic-ref') return arg === '--short' ? 'origin/main' : 'main'
      if (op === 'rev-list') return '0\t0'
      if (op === 'merge-base') return clone.head
      if (op === 'status' || op === 'tag' || op === 'fetch') return ''
      throw new Error(`Unexpected git command: ${[op, arg, path].join(' ')}`)
    })()
    return { stdout, stderr: '' }
  })
  const restart = vi.fn<ExtensionHost['restart']>(async () => 'build refused')
  let loadError: Parameters<ExtensionHost['onLoadError']>[0] | undefined
  const notice = vi.fn<(message: string) => void>()
  const fakeHost = {
    home: root,
    userHome: root,
    ultimateRoot: root,
    projectRoot: project,
    need: (api: unknown) => {
      if (api === WorkspacesApi) return { doc: workspaces }
      if (api === AutomationsApi) return { trigger: () => () => {}, matched: async () => {} }
      return {}
    },
    want: (api: unknown) => {
      if (api === PauseApi) return { paused: () => activity.paused }
      if (api === InstanceApi) return { running: async () => activity.previews }
      return undefined
    },
    implement: () => {},
    resource: (key: string, init: () => unknown) => {
      if (!resources.has(key)) resources.set(key, init())
      return resources.get(key)
    },
    harness: () => ({
      snapshot: async (doc: unknown, id: number) => {
        expect(id).toBe(ROOT_CONVERSATION_ID)
        return docs.get(doc)
      },
      observeCommits: (observer: {
        advance: (publication: { seq: number; changes: unknown[] }) => void
      }) => {
        commitObservers.add(observer.advance)
        return { detach: () => commitObservers.delete(observer.advance) }
      },
    }),
    conversations: () => activity.conversations,
    coreChanged: () => clone.stale,
    system: () => ({ process: { startedAt: new Date().toISOString() } }),
    onOpen: (open: (opened: { defer: (stop: () => void) => void }) => Promise<void>) => {
      opens.push(
        open({
          defer: (stop) => {
            closers.push(async () => {
              stop()
            })
          },
        }),
      )
    },
    onBeforeLoad: () => {},
    onLoadError: (callback: Parameters<ExtensionHost['onLoadError']>[0]) => {
      loadError = callback
    },
    onClose: (closer: () => Promise<void>) => closers.push(closer),
    react,
    restart,
    notice,
  }
  const host = fakeHost as unknown as ExtensionHost
  const actionContext = { host } as ActionContext
  const tickSettled = () => (resources.get('update.state') as { ticking?: Promise<void> }).ticking
  const attemptSettled = () =>
    (resources.get('update.auto-restart') as { current?: Promise<void> }).current
  return {
    root,
    installed,
    settings,
    activity,
    clone,
    docs,
    fakeHost,
    host,
    actionContext,
    restart,
    notice,
    close,
    open: () => Promise.all(opens.splice(0)),
    commit: async (changes: unknown[]) => {
      for (const advance of commitObservers) advance({ seq: 1, changes })
      await (resources.get('update.state') as { arming?: Promise<void> }).arming
    },
    state: () =>
      fakeHost.resource('update.state', () => {
        throw new Error('Missing update state')
      }) as Record<string, unknown>,
    loadError: async () => {
      loadError!('extension-name', 'Failed to load')
      await attemptSettled()
    },
    answer: () => {
      const registered = react.mock.calls.find(([key]) => key === 'idle-restart')!
      const [, events, handler, options] = registered
      expect(events).toEqual([Answered])
      expect(options).toEqual({ from: 'now' })
      return handler()
    },
    advance: async (ms: number) => {
      await vi.advanceTimersByTimeAsync(ms)
      await tickSettled()
      await attemptSettled()
    },
  }
}

type Fixture = Awaited<ReturnType<typeof fixture>>

it.each<[string, (fixture: Fixture) => void | Promise<void>]>([
  [
    'paused',
    ({ activity }) => {
      activity.paused = true
    },
  ],
  [
    'a dev checkout',
    ({ fakeHost, root }) => {
      fakeHost.projectRoot = root
    },
  ],
  [
    'a preview',
    () => {
      vi.stubEnv('ULTIMATE_INSTANCE_OWNER', 'owner')
    },
  ],
  ['an owed install', ({ root }) => writeFile(join(root, 'pnpm-lock.yaml'), 'owed')],
  [
    'a failed install',
    ({ state }) => {
      state().failed = { error: 'failed' }
    },
  ],
  [
    'an update',
    ({ state }) => {
      state().updating = Promise.resolve({ ok: true })
    },
  ],
  [
    'an install',
    ({ state }) => {
      state().installing = Promise.resolve()
    },
  ],
  [
    'a background command',
    ({ docs }) => {
      docs.set(BackgroundGroups, { started: { 2: ['group'] } })
    },
  ],
  [
    'a running preview',
    ({ activity }) => {
      activity.previews.push({ conversationId: 2 })
    },
  ],
])('blocks automatic restart with %s', async (_label, arrange) => {
  const f = await fixture()
  expect(await canAutoRestart(f.host)).toBe(true)
  await arrange(f)
  expect(await canAutoRestart(f.host)).toBe(false)
})

it.each<[string, (fixture: Fixture) => void]>([
  [
    'a busy ordinary chat',
    ({ activity }) => {
      activity.conversations.push({ busy: true })
    },
  ],
  [
    'a working conversation',
    ({ docs }) => {
      docs.set(Overview, { conversations: { 2: { runState: 'working' } } })
    },
  ],
  [
    'a queued conversation',
    ({ docs }) => {
      docs.set(Overview, { conversations: { 2: { runState: 'queued' } } })
    },
  ],
  [
    'a landing',
    ({ docs }) => {
      docs.set(workspaces, { queue: [{ state: 'landing' }] })
    },
  ],
  [
    'a pending test',
    ({ docs }) => {
      docs.set(PendingWork, { pending: { 2: { job: 'test' } } })
    },
  ],
])('allows automatic restart with %s', async (_label, arrange) => {
  const f = await fixture()
  arrange(f)
  expect(await canAutoRestart(f.host)).toBe(true)
})

it('drains during a run without resetting the settle timer and suppresses a failed fingerprint', async () => {
  const f = await fixture()
  vi.useFakeTimers()
  update(f.host)
  await f.advance(30_000)
  expect(f.restart).not.toHaveBeenCalled()
  expect(await actions.state(null, f.actionContext)).toMatchObject({ autoRestartWhenIdle: false })
  expect(await actions['set-auto-restart']({ enabled: true }, f.actionContext)).toMatchObject({
    autoRestartWhenIdle: true,
  })
  expect(await readJson(f.settings, null)).toEqual({
    update: { channel: 'nightly', autoRestartWhenIdle: true },
  })
  await f.open()
  await f.advance(AUTO_RESTART_SETTLE_MS - 1)
  expect(f.restart).not.toHaveBeenCalled()
  f.activity.conversations.push({ busy: true, inputAt: Date.now() })
  await f.commit([
    { type: 'task' },
    { type: 'submission' },
    { type: 'document', kind: 'change', record: { kind: Overview.definition.kind } },
  ])
  await f.answer()
  await f.advance(1)
  expect(f.restart).toHaveBeenCalledOnce()
  expect(f.restart).toHaveBeenCalledWith(expect.any(Function), {
    drain: { timeoutMs: 60_000, reason: 'Updating Ultimate', onTimeout: 'abort' },
    signal: expect.any(AbortSignal),
  })
  const attempt = join(f.root, 'update-auto-restart.json')
  expect(await readJson(attempt, null)).toEqual({ at: Date.now(), key: 'head:0' })
  expect(f.notice).toHaveBeenCalledWith('Automatic restart failed: build refused')
  await f.advance(TICK * 3)
  await f.advance(AUTO_RESTART_SETTLE_MS)
  await f.answer()
  await f.advance(AUTO_RESTART_SETTLE_MS)
  expect(f.restart).toHaveBeenCalledTimes(1)
  await writeFile(f.installed, 'installed')
  await f.answer()
  await f.advance(AUTO_RESTART_SETTLE_MS)
  expect(f.restart).toHaveBeenCalledTimes(2)
  expect(await readJson(attempt, null)).toEqual({
    at: Date.now(),
    key: `head:${(await stat(f.installed)).mtimeMs}`,
  })
  f.clone.head = 'other-head'
  await f.answer()
  await f.advance(AUTO_RESTART_SETTLE_MS)
  expect(f.restart).toHaveBeenCalledTimes(2)
  await f.advance(AUTO_RESTART_PAUSE)
  await f.answer()
  await f.advance(AUTO_RESTART_SETTLE_MS)
  expect(f.restart).toHaveBeenCalledTimes(3)
})

it('checks again after the tick’s settle window and cancels pending checks on close', async () => {
  const f = await fixture()
  await writeJson(f.settings, { update: { channel: 'nightly', autoRestartWhenIdle: true } })
  vi.useFakeTimers()
  update(f.host)
  await f.advance(30_000)
  await f.advance(AUTO_RESTART_SETTLE_MS - 1)
  expect(f.restart).not.toHaveBeenCalled()
  f.activity.previews.push({ conversationId: 2 })
  await f.advance(1)
  expect(f.restart).not.toHaveBeenCalled()
  f.activity.previews.length = 0
  await f.advance(TICK - AUTO_RESTART_SETTLE_MS - 30_000)
  await f.advance(AUTO_RESTART_SETTLE_MS - 1)
  expect(f.restart).not.toHaveBeenCalled()
  await f.advance(1)
  expect(f.restart).toHaveBeenCalledTimes(1)
  await f.answer()
  await f.close()
  expect(vi.getTimerCount()).toBe(0)
})

it('cancels the timer when a background command starts and waits a full window after it clears', async () => {
  const f = await fixture()
  await writeJson(f.settings, { update: { channel: 'nightly', autoRestartWhenIdle: true } })
  vi.useFakeTimers()
  update(f.host)
  await f.open()
  await f.advance(30_000)
  await f.advance(AUTO_RESTART_SETTLE_MS - 1_000)
  const change = {
    type: 'document',
    kind: 'change',
    record: { kind: BackgroundGroups.definition.kind },
  }
  f.docs.set(BackgroundGroups, { started: { '1': ['bg-1'] } })
  await f.commit([change])
  f.docs.set(BackgroundGroups, { started: {} })
  await f.commit([change])
  await f.advance(1_000)
  expect(f.restart).not.toHaveBeenCalled()
  await f.advance(AUTO_RESTART_SETTLE_MS - 1_001)
  expect(f.restart).not.toHaveBeenCalled()
  await f.advance(1)
  expect(f.restart).toHaveBeenCalledTimes(1)
})

it('does not restart when a new background group invalidates an in-flight check', async () => {
  const f = await fixture()
  await writeJson(f.settings, { update: { channel: 'nightly', autoRestartWhenIdle: true } })
  const checkPaused = Promise.withResolvers<void>()
  const releaseCheck = Promise.withResolvers<void>()
  let pauseNextSnapshot = false
  const originalHarness = f.fakeHost.harness()
  f.fakeHost.harness = () => ({
    ...originalHarness,
    snapshot: async (doc: unknown, id: number) => {
      const snapshot = await originalHarness.snapshot(doc, id)
      if (pauseNextSnapshot && doc === BackgroundGroups) {
        pauseNextSnapshot = false
        checkPaused.resolve()
        await releaseCheck.promise
      }
      return snapshot
    },
  })
  vi.useFakeTimers()
  update(f.host)
  await f.open()
  await f.advance(30_000)
  pauseNextSnapshot = true
  const firing = f.advance(AUTO_RESTART_SETTLE_MS)
  await checkPaused.promise
  f.docs.set(BackgroundGroups, { started: { 2: ['group'] } })
  await f.commit([
    { type: 'document', kind: 'change', record: { kind: BackgroundGroups.definition.kind } },
  ])
  releaseCheck.resolve()
  await firing
  expect(f.restart).not.toHaveBeenCalled()
  expect(await readJson(join(f.root, 'update-auto-restart.json'), null)).toBeNull()
})

it.each([
  [DRAIN_TIMED_OUT, 'answer'],
  [DRAIN_TIMED_OUT, 'tick'],
  ['A core swap is already in progress.', 'answer'],
])(
  'does not record an attempt or give notice for %s and retries after %s',
  async (error, retry) => {
    const f = await fixture()
    await writeJson(f.settings, { update: { channel: 'nightly', autoRestartWhenIdle: true } })
    f.restart.mockResolvedValueOnce(error)
    vi.useFakeTimers()
    update(f.host)
    await f.advance(30_000)
    await f.advance(AUTO_RESTART_SETTLE_MS)
    expect(f.restart).toHaveBeenCalledOnce()
    const attempt = join(f.root, 'update-auto-restart.json')
    expect(await readJson(attempt, null)).toBeNull()
    expect(f.notice).not.toHaveBeenCalled()
    let fileBeforeRestart: unknown = 'unread'
    f.restart.mockImplementationOnce(async (approved) => {
      fileBeforeRestart = await readJson(attempt, null)
      await approved(2)
      return 'activation failed'
    })
    if (retry === 'answer') await f.answer()
    else await f.advance(TICK - 30_000 - AUTO_RESTART_SETTLE_MS)
    await f.advance(AUTO_RESTART_SETTLE_MS)
    expect(f.restart).toHaveBeenCalledTimes(2)
    expect(fileBeforeRestart).toBeNull()
    expect(await readJson(attempt, null)).toEqual({ at: Date.now(), key: 'head:0' })
  },
)

it('aborts an in-flight automatic drain silently when a background server starts, the host pauses, or auto-restart is disabled', async () => {
  for (const revoke of ['background', 'pause', 'disable'] as const) {
    const f = await fixture()
    await writeJson(f.settings, { update: { channel: 'nightly', autoRestartWhenIdle: true } })
    const started = Promise.withResolvers<AbortSignal>()
    f.restart.mockImplementationOnce(async (_approved, options) => {
      const signal = options!.signal!
      started.resolve(signal)
      return new Promise<string>((resolve) => {
        signal.addEventListener('abort', () => resolve(RESTART_ABORTED), { once: true })
      })
    })
    vi.useFakeTimers()
    update(f.host)
    await f.open()
    await f.advance(30_000)
    const draining = f.advance(AUTO_RESTART_SETTLE_MS)
    const signal = await started.promise
    expect(signal.aborted).toBe(false)
    if (revoke === 'background') {
      f.docs.set(BackgroundGroups, { started: { 2: ['dev-server'] } })
      await f.commit([
        { type: 'document', kind: 'change', record: { kind: BackgroundGroups.definition.kind } },
      ])
    } else if (revoke === 'pause') {
      f.activity.paused = true
      await f.commit([{ type: 'document', kind: 'change', record: { kind: 'pause.state' } }])
    } else {
      await actions['set-auto-restart']({ enabled: false }, f.actionContext)
    }
    expect(signal.aborted).toBe(true)
    await draining
    expect(await readJson(join(f.root, 'update-auto-restart.json'), null)).toBeNull()
    expect(f.notice).not.toHaveBeenCalled()
    await f.close()
    vi.useRealTimers()
  }
})

it('restarts immediately after a stale-core extension load error', async () => {
  const f = await fixture()
  vi.useFakeTimers()
  update(f.host)
  await f.loadError()
  expect(f.restart).toHaveBeenCalledWith(expect.any(Function), { force: true, drain: false })
})
