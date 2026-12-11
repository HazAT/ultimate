import { mkdir, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import { afterEach, expect, it, vi } from 'vitest'
import { exec } from '../../../lib/exec.ts'
import { readJson, writeJson } from '../../../lib/json-file.ts'
import { userSettingsPath } from '../../../lib/settings.ts'
import type { ActionContext } from '../../../server/actions.ts'
import type { ExtensionHost } from '../../../server/extensions.ts'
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
  IDLE_RESTART_QUIET_MS,
  isIdle,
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
  const root = await temp('ultimate-update-idle-')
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
      if (op === 'status' || op === 'tag' || op === 'fetch') return ''
      throw new Error(`Unexpected git command: ${[op, arg, path].join(' ')}`)
    })()
    return { stdout, stderr: '' }
  })
  const restart = vi.fn<(approved: () => Promise<void>) => Promise<string>>(
    async () => 'build refused',
  )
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
    onLoadError: () => {},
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
    'a background command',
    ({ docs }) => {
      docs.set(BackgroundGroups, { started: { 2: ['group'] } })
    },
  ],
  [
    'a pending test',
    ({ docs }) => {
      docs.set(PendingWork, { pending: { 2: { job: 'test' } } })
    },
  ],
  [
    'a running preview',
    ({ activity }) => {
      activity.previews.push({ conversationId: 2 })
    },
  ],
])('is not idle with %s', async (_label, arrange) => {
  const f = await fixture()
  expect(await isIdle(f.host)).toBe(true)
  await arrange(f)
  expect(await isIdle(f.host)).toBe(false)
})

it('persists opt-in and waits for a full quiet window, then suppresses the failed fingerprint', async () => {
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
  await f.advance(IDLE_RESTART_QUIET_MS - 1)
  expect(f.restart).not.toHaveBeenCalled()
  await f.answer()
  await f.advance(IDLE_RESTART_QUIET_MS - 1)
  expect(f.restart).not.toHaveBeenCalled()
  await f.advance(1)
  expect(f.restart).toHaveBeenCalledTimes(1)
  const attempt = join(f.root, 'update-auto-restart.json')
  expect(await readJson(attempt, null)).toEqual({ at: Date.now(), key: 'head:0' })
  expect(f.notice).toHaveBeenCalledWith('Idle automatic restart failed: build refused')
  await f.advance(TICK * 3)
  await f.advance(IDLE_RESTART_QUIET_MS)
  await f.answer()
  await f.advance(IDLE_RESTART_QUIET_MS)
  expect(f.restart).toHaveBeenCalledTimes(1)
  await writeFile(f.installed, 'installed')
  await f.answer()
  await f.advance(IDLE_RESTART_QUIET_MS)
  expect(f.restart).toHaveBeenCalledTimes(2)
  expect(await readJson(attempt, null)).toEqual({
    at: Date.now(),
    key: `head:${(await stat(f.installed)).mtimeMs}`,
  })
  f.clone.head = 'other-head'
  await f.answer()
  await f.advance(IDLE_RESTART_QUIET_MS)
  expect(f.restart).toHaveBeenCalledTimes(2)
  await f.advance(AUTO_RESTART_PAUSE)
  await f.answer()
  await f.advance(IDLE_RESTART_QUIET_MS)
  expect(f.restart).toHaveBeenCalledTimes(3)
})

it('checks again at the end of the tick’s quiet window and cancels pending checks on close', async () => {
  const f = await fixture()
  await writeJson(f.settings, { update: { channel: 'nightly', autoRestartWhenIdle: true } })
  vi.useFakeTimers()
  update(f.host)
  await f.advance(30_000)
  await f.advance(IDLE_RESTART_QUIET_MS - 1)
  expect(f.restart).not.toHaveBeenCalled()
  f.activity.conversations.push({ busy: true })
  await f.advance(1)
  expect(f.restart).not.toHaveBeenCalled()
  f.activity.conversations.length = 0
  await f.advance(TICK - IDLE_RESTART_QUIET_MS - 30_000)
  await f.advance(IDLE_RESTART_QUIET_MS - 1)
  expect(f.restart).not.toHaveBeenCalled()
  await f.advance(1)
  expect(f.restart).toHaveBeenCalledTimes(1)
  await f.answer()
  await f.close()
  expect(vi.getTimerCount()).toBe(0)
})

it('starts a full 30-second quiet window only after background work clears and resets on recent activity', async () => {
  const f = await fixture()
  await writeJson(f.settings, { update: { channel: 'nightly', autoRestartWhenIdle: true } })
  f.docs.set(BackgroundGroups, { started: { '1': ['bg-1'] } })
  vi.useFakeTimers()
  update(f.host)
  await f.open()
  await f.advance(30_000)
  await f.advance(IDLE_RESTART_QUIET_MS - 1_000)
  f.docs.set(BackgroundGroups, { started: {} })
  await f.commit([
    { type: 'document', kind: 'change', record: { kind: BackgroundGroups.definition.kind } },
  ])
  await f.advance(1_000)
  expect(f.restart).not.toHaveBeenCalled()
  await f.advance(IDLE_RESTART_QUIET_MS - 1_001)
  expect(f.restart).not.toHaveBeenCalled()
  await f.advance(1)
  expect(f.restart).toHaveBeenCalledTimes(1)
})

it('does not persist a suppression guard when activity cancels an in-flight idle check before restart', async () => {
  const f = await fixture()
  await writeJson(f.settings, { update: { channel: 'nightly', autoRestartWhenIdle: true } })
  const checkPaused = Promise.withResolvers<void>()
  const releaseCheck = Promise.withResolvers<void>()
  let pauseNextSnapshot = false
  const originalHarness = f.fakeHost.harness()
  f.fakeHost.harness = () => ({
    ...originalHarness,
    snapshot: async (doc: unknown, id: number) => {
      if (pauseNextSnapshot && doc === Overview) {
        pauseNextSnapshot = false
        checkPaused.resolve()
        await releaseCheck.promise
      }
      return originalHarness.snapshot(doc, id)
    },
  })
  vi.useFakeTimers()
  update(f.host)
  await f.open()
  await f.advance(30_000)
  pauseNextSnapshot = true
  const firing = f.advance(IDLE_RESTART_QUIET_MS)
  await checkPaused.promise
  await f.commit([{ type: 'task' }])
  releaseCheck.resolve()
  await firing
  expect(f.restart).not.toHaveBeenCalled()
  const attempt = join(f.root, 'update-auto-restart.json')
  expect(await readJson(attempt, null)).toBeNull()
  let fileBeforeRestart: unknown = 'unread'
  f.restart.mockImplementationOnce(async () => {
    fileBeforeRestart = await readJson(attempt, null)
    return 'A core swap is already in progress.'
  })
  await f.advance(IDLE_RESTART_QUIET_MS)
  expect(f.restart).toHaveBeenCalledTimes(1)
  expect(fileBeforeRestart).toBeNull()
  expect(await readJson(attempt, null)).toBeNull()
  f.restart.mockImplementationOnce(async (approved?: () => Promise<void>) => {
    expect(await readJson(attempt, null)).toBeNull()
    await approved?.()
    return ''
  })
  await f.answer()
  await f.advance(IDLE_RESTART_QUIET_MS)
  expect(f.restart).toHaveBeenCalledTimes(2)
  expect(await readJson(attempt, null)).toEqual({ at: Date.now(), key: 'head:0' })
})
