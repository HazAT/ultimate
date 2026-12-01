import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { ActionContext } from '../../../server/actions.ts'
import type { ExtensionHost } from '../../../server/extensions.ts'
import { exec } from '../../../lib/exec.ts'
import { removeTemp, temp } from '../../../test/helpers.ts'
import { AutomationsApi } from '../../automations/api.ts'
import { ConversationsApi } from '../../conversations/api.ts'
import { SubagentsApi } from '../../subagents/api.ts'
import { WorkspacesApi } from '../../workspaces/api.ts'
import update, { actions } from '../server.ts'

vi.mock('../../../lib/exec.ts', () => ({ exec: vi.fn<typeof exec>() }))

const homes: string[] = []
afterEach(async () => {
  vi.useRealTimers()
  vi.resetAllMocks()
  for (const home of homes.splice(0)) await removeTemp(home)
})

type CloneMock = {
  head: string
  remoteHead: string
  ahead: number
  behind: number
  dirty: boolean
}

async function updateFixture(options: {
  initial?: Partial<CloneMock>
  snapshot?: () => Promise<null>
  coreChanged?: boolean
}) {
  const root = await temp('ultimate-update-stale-tick-')
  homes.push(root)
  await mkdir(join(root, '.git'), { recursive: true })
  await mkdir(join(root, 'node_modules/.pnpm'), { recursive: true })
  await writeFile(join(root, '.git/FETCH_HEAD'), '')
  await writeFile(join(root, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n')
  await writeFile(join(root, 'node_modules/.pnpm/lock.yaml'), 'lockfileVersion: 9\n')

  const clone: CloneMock = {
    head: 'aaaaaaa',
    remoteHead: 'bbbbbbb',
    ahead: 0,
    behind: 2,
    dirty: false,
    ...options.initial,
  }

  vi.mocked(exec).mockImplementation(async (_command, args = []) => {
    const argv = [...args]
    if (argv[0] === 'rev-parse' && argv[1] === '--git-path')
      return { stdout: `${join(root, '.git', argv[2])}\n`, stderr: '' }
    if (argv[0] === 'rev-parse' && argv[1] === 'HEAD')
      return { stdout: `${clone.head}\n`, stderr: '' }
    if (argv[0] === 'rev-parse' && argv[1] === 'origin/main')
      return { stdout: `${clone.remoteHead}\n`, stderr: '' }
    if (argv[0] === 'symbolic-ref' && argv[1] === '--short')
      return { stdout: 'origin/main\n', stderr: '' }
    if (argv[0] === 'symbolic-ref' && argv[1] === '--quiet') return { stdout: 'main\n', stderr: '' }
    if (argv[0] === 'rev-list') return { stdout: `${clone.ahead}\t${clone.behind}\n`, stderr: '' }
    if (argv[0] === 'status') return { stdout: clone.dirty ? ' M README.md\n' : '', stderr: '' }
    if (argv[0] === 'fetch') return { stdout: '', stderr: '' }
    if (argv[0] === 'log')
      return { stdout: 'bbbbbbb\tsecond change\nccccccc\tfirst change\n', stderr: '' }
    if (argv[0] === 'diff' && argv[1] === '--name-only') {
      if (argv.includes('pnpm-lock.yaml')) return { stdout: '', stderr: '' }
      return { stdout: 'extensions/update/server.ts\n', stderr: '' }
    }
    if (argv[0] === 'merge' && argv[1] === '--ff-only') {
      clone.head = clone.remoteHead
      clone.behind = 0
      return { stdout: '', stderr: '' }
    }
    if (argv[0] === 'remote') return { stdout: '', stderr: '' }
    throw new Error(`unexpected git args: ${argv.join(' ')}`)
  })

  const resources = new Map<string, unknown>()
  const opens: Promise<void>[] = []
  const closers: (() => Promise<void>)[] = []
  const notices: string[] = []
  const restarts: number[] = []
  const reactors: Record<string, (tx: unknown, event: unknown) => Promise<void>> = {}
  const host = {
    home: root,
    ultimateRoot: root,
    projectRoot: root,
    need: (api: unknown) => {
      if (api === WorkspacesApi) return { doc: {} }
      if (api === ConversationsApi) return { summaryModel: async () => undefined }
      if (api === SubagentsApi) return { standing: async () => 1 }
      if (api === AutomationsApi) return { trigger: () => async () => {}, matched: async () => {} }
      return {}
    },
    want: () => undefined,
    implement: () => {},
    resource: (name: string, create: () => unknown) => {
      if (!resources.has(name)) resources.set(name, create())
      return resources.get(name)
    },
    coreChanged: () => options.coreChanged ?? false,
    restart: async () => {
      restarts.push(1)
      return ''
    },
    system: () => ({ process: { startedAt: new Date(Date.now() + 60_000).toISOString() } }),
    onLoadError: () => {},
    onBeforeLoad: () => {},
    onOpen: (open: (opened: { defer: (close: () => Promise<void>) => void }) => Promise<void>) =>
      opens.push(open({ defer: (close) => closers.push(close) })),
    react: (
      name: string,
      _events: unknown,
      handler: (tx: unknown, event: unknown) => Promise<void>,
    ) => void (reactors[name] = handler),
    onClose: (close: () => Promise<void>) => closers.push(close),
    notice: (message: string) => notices.push(message),
    extensions: () => [],
    emit: () => {},
    harness: () => ({
      snapshot: options.snapshot ?? (async () => null),
      commit: async () => {},
      conversation: async () => ({ submit: async () => {} }),
    }),
  } as unknown as ExtensionHost

  return {
    host,
    actionContext: { host } as ActionContext,
    notices,
    restarts,
    reactors,
    closeAll: async () => {
      await Promise.all(opens.splice(0))
      for (const close of closers.splice(0)) await close()
    },
  }
}

it('does not let an earlier tick overwrite the post-update latest state', async () => {
  const tickPaused = Promise.withResolvers<void>()
  const releaseTick = Promise.withResolvers<null>()
  let snapshotCalls = 0
  const { host, actionContext, notices, closeAll } = await updateFixture({
    snapshot: async () => {
      snapshotCalls++
      if (snapshotCalls === 1) {
        tickPaused.resolve()
        return releaseTick.promise
      }
      return null
    },
  })

  vi.useFakeTimers()
  update(host)
  await vi.advanceTimersByTimeAsync(30_000)
  await tickPaused.promise

  const result = await actions.update(null, actionContext)
  expect(result).toMatchObject({ ok: true, from: 'aaaaaaa', to: 'bbbbbbb', commits: 2 })

  const rightAfterUpdate = await actions.state(null, actionContext)
  expect(rightAfterUpdate).toMatchObject({ head: 'bbbbbbb', behind: 0 })

  releaseTick.resolve(null)
  await closeAll()

  const afterEarlierTickFinished = await actions.state(null, actionContext)
  expect(afterEarlierTickFinished).toMatchObject({
    head: 'bbbbbbb',
    behind: 0,
    updated: { ok: true, from: 'aaaaaaa', to: 'bbbbbbb', commits: 2 },
  })
  expect(notices).toEqual([])
})

it('restarts the host after an update that needs a restart, not after one that does not', async () => {
  const { host, restarts, reactors, closeAll } = await updateFixture({ coreChanged: true })
  update(host)
  await reactors['restart-updated'](null, { data: { needsRestart: false } })
  await closeAll()
  expect(restarts).toHaveLength(0)
  await reactors['restart-updated'](null, { data: { needsRestart: true } })
  await vi.waitFor(() => expect(restarts).toHaveLength(1))
})
