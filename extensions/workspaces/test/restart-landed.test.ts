import { mkdir, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createModels } from '@earendil-works/pi-ai/models'
import { createRegistry, Harness, MemoryStorage } from '@earendil-works/pi-durable'
import { afterEach, expect, it, vi } from 'vitest'
import { eventLog, eventStatusReader } from '../../../server/events.ts'
import type { ExtensionHost } from '../../../server/extensions.ts'
import { context } from '../../../server/harness.ts'
import { apis, createTestExtensionHost, removeTemp, temp, until } from '../../../test/helpers.ts'
import { AutomationsApi } from '../../automations/api.ts'
import update from '../../update/server.ts'
import { SubmissionLanded } from '../api.ts'
import workspaceExtension, { restartAfterLanding } from '../server.ts'

const dirs: string[] = []
afterEach(async () => {
  delete process.env.ULTIMATE_INSTANCE_OWNER
  for (const dir of dirs.splice(0)) await removeTemp(dir)
})

async function cloneDir() {
  const dir = await temp('ultimate-restart-landed-')
  dirs.push(dir)
  return dir
}

function fakeHost(
  root: string,
  overrides: {
    projectRoot?: string
    coreChanged?: boolean
    startedAt?: number
    restartResult?: string
  } = {},
) {
  const restart = vi.fn<ExtensionHost['restart']>(
    async () => overrides.restartResult ?? 'Restart refused in test',
  )
  const notice = vi.fn<ExtensionHost['notice']>()
  const host = createTestExtensionHost({
    projectRoot: overrides.projectRoot ?? root,
    ultimateRoot: root,
    coreChanged: () => overrides.coreChanged ?? false,
    system: () => ({
      process: { startedAt: new Date(overrides.startedAt ?? Date.now()).toISOString() },
    }),
    restart,
    notice,
  })
  return { host, restart, notice }
}

it('restarts on coreChanged when update is disabled and surfaces non-swap errors', async () => {
  const root = await cloneDir()
  const { host, restart, notice } = fakeHost(root, { coreChanged: true })
  await restartAfterLanding(host)
  expect(restart).toHaveBeenCalledOnce()
  expect(restart).toHaveBeenCalledWith(expect.any(Function), {
    drain: { timeoutMs: 90_000, reason: 'Restarting for landed core changes' },
  })
  expect(notice).toHaveBeenCalledWith('Restart after landing failed: Restart refused in test')
})

it('ignores an already-running core swap without leaving a notice', async () => {
  const root = await cloneDir()
  const { host, restart, notice } = fakeHost(root, {
    coreChanged: true,
    restartResult: 'A core swap is already in progress',
  })
  await restartAfterLanding(host)
  expect(restart).toHaveBeenCalledOnce()
  expect(notice).not.toHaveBeenCalled()
})

it('restarts when packages were installed after boot and lockfile matches', async () => {
  const root = await cloneDir()
  const bootedAt = Date.now() - 60_000
  await writeFile(join(root, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n')
  await mkdir(join(root, 'node_modules/.pnpm'), { recursive: true })
  const installed = join(root, 'node_modules/.pnpm/lock.yaml')
  await writeFile(installed, 'lockfileVersion: 9\n')
  const { host, restart } = fakeHost(root, { startedAt: bootedAt })
  await restartAfterLanding(host)
  expect(restart).toHaveBeenCalledOnce()

  const older = new Date(bootedAt - 60_000)
  await utimes(installed, older, older)
  const staleCheck = fakeHost(root, { startedAt: bootedAt })
  await restartAfterLanding(staleCheck.host)
  expect(staleCheck.restart).not.toHaveBeenCalled()
})

it('skips auto-restart when installOwed is true, ULTIMATE_INSTANCE_OWNER is set, or roots differ', async () => {
  const root = await cloneDir()
  const other = await cloneDir()
  await writeFile(join(root, 'pnpm-lock.yaml'), 'lockfileVersion: 9\nnew: true\n')

  const owed = fakeHost(root, { coreChanged: true })
  await restartAfterLanding(owed.host)
  expect(owed.restart).not.toHaveBeenCalled()

  await mkdir(join(root, 'node_modules/.pnpm'), { recursive: true })
  await writeFile(join(root, 'node_modules/.pnpm/lock.yaml'), 'lockfileVersion: 9\nnew: true\n')

  const differentRoot = fakeHost(root, { projectRoot: other, coreChanged: true })
  await restartAfterLanding(differentRoot.host)
  expect(differentRoot.restart).not.toHaveBeenCalled()

  process.env.ULTIMATE_INSTANCE_OWNER = 'preview-owner'
  const preview = fakeHost(root, { coreChanged: true })
  await restartAfterLanding(preview.host)
  expect(preview.restart).not.toHaveBeenCalled()
})

it('restarts once on SubmissionLanded when both workspaces and update are enabled, and skips registration on previews', async () => {
  const root = await cloneDir()
  const bootWith = async (preview: boolean) => {
    if (preview) process.env.ULTIMATE_INSTANCE_OWNER = 'preview-owner'
    else delete process.env.ULTIMATE_INSTANCE_OWNER
    const storage = new MemoryStorage()
    const registry = createRegistry()
    const harness = await Harness.open(storage, { models: createModels(), registry }, context)
    await harness.root(context, { agent: { model: { provider: 'faux', modelId: 'faux-1' } } })
    const events = eventLog(
      () => harness,
      () => eventStatusReader(storage),
      (_call, work) => work(),
    )
    const resources = new Map<string, unknown>()
    const closers: (() => Promise<void>)[] = []
    const reactors: ReturnType<typeof events.reactor>[] = []
    const registered: string[] = []
    const restart = vi.fn<ExtensionHost['restart']>(
      async () => 'A core swap is already in progress',
    )
    const notice = vi.fn<ExtensionHost['notice']>()
    const services = apis()
    services.implement(AutomationsApi, {
      trigger: () => () => {},
      matched: async () => {},
    } as never)
    const bootedAt = new Date().toISOString()
    const host = createTestExtensionHost({
      home: root,
      projectRoot: root,
      ultimateRoot: root,
      harness: () => harness,
      emit: events.emit,
      eventLog: events.eventLog,
      react: (...args: Parameters<typeof events.reactor>) => {
        registered.push(args[0])
        reactors.push(events.reactor(...args))
      },
      ...services,
      resource<T>(key: string, create: () => T): T {
        if (!resources.has(key)) resources.set(key, create())
        return resources.get(key) as T
      },
      coreChanged: () => true,
      system: () => ({ process: { startedAt: bootedAt } }),
      restart,
      notice,
      onOpen: () => {},
      onClose: (close: () => Promise<void>) => closers.push(close),
      onLoadError: () => {},
      onBeforeLoad: () => {},
    })
    workspaceExtension(host)
    update(host)
    for (const reactor of reactors) await reactor.start()
    return {
      registered,
      restart,
      notice,
      emitLanded: () =>
        harness.commit(
          (tx) =>
            events.emit(tx, SubmissionLanded, {
              submission: 's1',
              conversationId: 2 as never,
              at: 1 as never,
              sha: 'aaaaaaa',
              base: 'bbbbbbb',
              target: 'main',
              lander: 3 as never,
              divergence: 'None',
              title: 'core change',
              commits: [{ sha: 'aaaaaaa', subject: 'core change' }],
              commitCount: 1,
              paths: ['server/main.ts'],
            }),
          context,
        ),
      close: async () => {
        for (const reactor of reactors) await reactor.stop()
        for (const close of closers) await close()
        await harness.close(context)
      },
    }
  }

  const normal = await bootWith(false)
  try {
    expect(normal.registered).toContain('restart-landed')
    expect(normal.registered).not.toContain('install-landed')
    await normal.emitLanded()
    await until(() => normal.restart.mock.calls.length > 0)
    expect(normal.restart).toHaveBeenCalledOnce()
    expect(normal.notice).not.toHaveBeenCalled()
  } finally {
    await normal.close()
  }

  const preview = await bootWith(true)
  try {
    expect(preview.registered).not.toContain('restart-landed')
    await preview.emitLanded()
    expect(preview.restart).not.toHaveBeenCalled()
  } finally {
    await preview.close()
  }
})
