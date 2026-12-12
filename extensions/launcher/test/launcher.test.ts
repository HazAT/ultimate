import { mkdir, readFile, realpath, stat, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { ProjectTrustStore } from '@earendil-works/pi-coding-agent'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as commands from '../../../lib/exec.ts'
import * as timers from '../../../lib/timers.shared.ts'
import { projectHome } from '../../../lib/project-paths.ts'
import type { ActionContext } from '../../../server/actions.ts'
import type { ExtensionHost } from '../../../server/extensions.ts'
import type { ProjectInfo } from '../../../server/project.ts'
import { temp } from '../../../test/helpers.ts'
import { InstanceDriver } from '../api.ts'
import type { InstanceDriverService, InstanceStartOptions } from '../api.ts'
import { detachedDriver, supervisorEnv } from '../driver.ts'
import { actions } from '../server.ts'

vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>()
  return { ...fs, readFile: vi.fn<typeof fs.readFile>(fs.readFile) }
})

const port = 4748
const url = `http://127.0.0.1:${port}`
const systemEvent = (root: string) =>
  new Response(
    `retry: 500\n\nevent: system\ndata: ${JSON.stringify({ project: { root }, process: { pid: process.pid } })}\n\n`,
    { headers: { 'Content-Type': 'text/event-stream' } },
  )

let userHome: string
let ctx: ActionContext
let projects: ProjectInfo[]
let trust: ProjectTrustStore
let driver: InstanceDriverService | undefined
const managedStart = vi.fn<InstanceDriverService['start']>(lock)
const managedStop = vi.fn<InstanceDriverService['stop']>(async () => {})

async function lock(
  { home, projectRoot }: Pick<InstanceStartOptions, 'home' | 'projectRoot'>,
  pid = process.pid,
) {
  await mkdir(home, { recursive: true })
  await writeFile(join(home, 'ultimate.lock'), JSON.stringify({ pid, port, project: projectRoot }))
}

async function folder(name: string) {
  const path = join(userHome, name)
  await mkdir(path, { recursive: true })
  return path
}

function project(root: string, fields: Partial<ProjectInfo> = {}): ProjectInfo {
  return {
    root,
    home: projectHome(root, userHome),
    name: root.split('/').at(-1)!,
    current: false,
    conversations: [],
    ...fields,
  }
}

const configure = (value: object) =>
  writeFile(join(userHome, '.ultimate', 'settings.json'), JSON.stringify(value))

beforeEach(async () => {
  const workspace = await temp('ultimate-launcher-')

  userHome = await realpath(workspace)
  projects = []
  await folder('.ultimate')
  trust = new ProjectTrustStore(join(userHome, '.ultimate'))
  driver = { name: 'managed', start: managedStart, stop: managedStop }
  ctx = {
    host: {
      userHome,
      ultimateRoot: userHome,
      projects: async () => projects,
      extensions: () => [],
      want: (token: typeof InstanceDriver) => (token === InstanceDriver ? driver : undefined),
      notice: vi.fn<ExtensionHost['notice']>(),
      system: () => ({ process: { url } }),
    } as unknown as ExtensionHost,
    signal: new AbortController().signal,
    by: { source: 'agent' },
  } as ActionContext
})

afterEach(() => {
  vi.resetAllMocks()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

it('takes the current optional driver on every call and restores detached when it disappears', async () => {
  const root = await folder('checkout')
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof globalThis.fetch>(async () => systemEvent(root)),
  )
  expect((await actions.config(null, ctx)).driver).toBe('managed')
  await actions.start({ mode: 'existing', path: root }, ctx)
  expect(managedStart).toHaveBeenCalledOnce()
  driver = undefined
  const detached = vi.spyOn(detachedDriver, 'start').mockImplementation(async (options) => {
    await lock(options)
  })
  expect((await actions.config(null, ctx)).driver).toBe('detached')
  await actions.start({ mode: 'existing', path: root }, ctx)
  expect(detached).toHaveBeenCalledOnce()
})

it('does not pass the parent supervisor environment on to a detached child', () => {
  const reserved = [
    'ULTIMATE_HOME',
    'ULTIMATE_PROJECT',
    'ULTIMATE_PORT',
    'ULTIMATE_SUPERVISED',
    'ULTIMATE_GENERATION',
    'ULTIMATE_PUBLIC_URL',
    'ULTIMATE_PREVIOUS_BUILD',
    'ULTIMATE_INSTANCE_OWNER',
    'NODE_ENV',
  ]
  for (const name of reserved) vi.stubEnv(name, 'inherited')
  const env = supervisorEnv({ ULTIMATE_HOME: '/wrong-home', CUSTOM: 'kept' })
  expect(Object.keys(env)).not.toEqual(expect.arrayContaining(reserved))
  for (const name of reserved) expect(env).not.toHaveProperty(name)
  expect(env.CUSTOM).toBe('kept')
})

it('initializes a new project, rejects unsafe names and existing targets, and trusts new and existing by default', async () => {
  const root = await folder('checkout')
  const created = join(userHome, 'Projects', 'new-app')
  const git = vi.spyOn(commands, 'exec').mockResolvedValue({ stdout: '', stderr: '' })
  for (const name of ['..', 'a/b', 'a\\b', '.hidden', '-bad', '']) {
    await expect(actions.start({ mode: 'new', name }, ctx)).rejects.toThrow('folder name')
  }
  const elsewhere = await folder('outside-projects')
  await folder('Projects')
  await symlink(elsewhere, join(userHome, 'Projects', 'escape'))
  await expect(actions.start({ mode: 'new', name: 'escape' }, ctx)).rejects.toThrow(
    'already exists',
  )
  await folder('.ultimate/private')
  for (const path of ['/', '~', '~/.ultimate/private']) {
    await expect(actions.start({ mode: 'existing', path }, ctx)).rejects.toThrow('allowedRoots')
  }
  expect(git).not.toHaveBeenCalled()
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(systemEvent(root))
    .mockResolvedValueOnce(systemEvent(created))
  vi.stubGlobal('fetch', fetch)
  await actions.start({ mode: 'existing', path: '~/checkout' }, ctx)
  await actions.start({ mode: 'new', name: 'new-app' }, ctx)
  await expect(actions.start({ mode: 'new', name: 'new-app' }, ctx)).rejects.toThrow(
    'already exists',
  )
  expect((await stat(created)).isDirectory()).toBe(true)
  expect(git).toHaveBeenCalledExactlyOnceWith(
    'git',
    ['init'],
    expect.objectContaining({
      cwd: created,
      env: expect.objectContaining({ GIT_TERMINAL_PROMPT: '0' }),
    }),
  )
  expect(trust.getEntry(root)?.decision).toBe(true)
  expect(trust.getEntry(created)?.decision).toBe(true)
})

it('clones only allowed Git URLs and trusts clones only when explicitly asked', async () => {
  const git = vi.spyOn(commands, 'exec').mockResolvedValue({ stdout: '', stderr: '' })
  const fetch = vi.fn<typeof globalThis.fetch>()
  vi.stubGlobal('fetch', fetch)
  for (const repoUrl of [
    'file:///tmp/repo',
    'ext::anything',
    '-oProxyCommand=bad',
    'http://example.test/a',
    'ssh://bad_host/a',
    'git@example.test:-option',
  ]) {
    await expect(actions.start({ mode: 'clone', url: repoUrl }, ctx)).rejects.toThrow('Git URL')
  }
  expect(git).not.toHaveBeenCalled()
  for (const [repoUrl, name, preTrust] of [
    ['https://example.test/org/https-repo.git', 'https-repo', undefined],
    ['ssh://git@example.test/org/ssh-repo.git', 'ssh-repo', true],
    ['git@example.test:org/scp-repo.git', 'scp-repo', undefined],
  ] as const) {
    const root = join(userHome, 'Projects', name)
    fetch.mockResolvedValueOnce(systemEvent(root))
    expect(
      (await actions.start({ mode: 'clone', url: repoUrl, ...(preTrust && { preTrust }) }, ctx))
        .root,
    ).toBe(root)
    expect(git).toHaveBeenLastCalledWith(
      'git',
      ['-c', 'protocol.file.allow=never', 'clone', '--', repoUrl, root],
      expect.objectContaining({
        timeout: 120_000,
        env: expect.objectContaining({ GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: 'https:ssh' }),
      }),
    )
    expect(trust.getEntry(root)?.decision).toBe(preTrust)
  }
})

it('waits past a colliding project and sends the initial prompt only to the matching instance', async () => {
  const root = await folder('checkout')
  const retried = vi.spyOn(timers, 'pace').mockImplementation(async () => {})
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(systemEvent('/other-project'))
    .mockResolvedValueOnce(systemEvent(root))
    .mockResolvedValueOnce(Response.json({ result: 42 }))
    .mockResolvedValueOnce(Response.json({ ok: true }))
  vi.stubGlobal('fetch', fetch)
  expect(
    await actions.start({ mode: 'existing', path: root, prompt: '  Begin here  ' }, ctx),
  ).toMatchObject({ root, url, promptSent: true })
  expect(retried).toHaveBeenCalledOnce()
  expect(fetch.mock.calls.map(([address]) => address)).toEqual([
    `${url}/api/events`,
    `${url}/api/events`,
    `${url}/api/extensions/subagents/actions/standing`,
    `${url}/api/conversations/42/submit`,
  ])
  expect(JSON.parse(fetch.mock.calls[2][1]?.body as string)).toEqual({ args: { name: 'ultimate' } })
  const submit = fetch.mock.calls[3][1]
  expect(new Headers(submit?.headers).get('X-Ultimate-Source')).toBe('agent')
  expect(JSON.parse(submit?.body as string)).toEqual({ text: 'Begin here' })
})

it('lists only existing stopped projects in opened order and guards self-stop', async () => {
  const first = project(await folder('first'), { openedAt: 1 })
  const second = project(await folder('second'), { openedAt: 2 })
  const current = project(await folder('current'), { current: true })
  const running = project(await folder('running'), { running: { pid: process.pid, url } })
  projects = [first, current, running, project(join(userHome, 'missing')), second]
  expect((await actions.stopped(null, ctx)).map((item) => item.name)).toEqual(['second', 'first'])
  await expect(actions.stop({ root: current.root! }, ctx)).rejects.toThrow('self: true')
  expect(managedStop).not.toHaveBeenCalled()
})

it('signals only a supervisor matching the held lock, not a stale or unrelated PID', async () => {
  const root = await folder('checkout')
  const sibling = project(root, { running: { pid: process.pid, url } })
  driver = undefined
  projects = [sibling]
  await lock({ home: sibling.home, projectRoot: root })
  const kill = vi.spyOn(process, 'kill').mockImplementation(() => {
    throw Object.assign(new Error('Process exited'), { code: 'ESRCH' })
  })
  const fs = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
  const command = vi
    .mocked(readFile)
    .mockImplementation(async (...args) =>
      args[0] === `/proc/${process.pid}/cmdline` ? 'node\0other.ts\0' : fs.readFile(...args),
    )
  const ps = vi.spyOn(commands, 'exec').mockResolvedValue({ stdout: 'node other.ts', stderr: '' })
  using db = new DatabaseSync(join(sibling.home, 'ultimate.lock.db'))
  db.exec('BEGIN EXCLUSIVE')
  await expect(actions.stop({ url }, ctx)).rejects.toThrow('Cannot verify')
  expect(kill).not.toHaveBeenCalled()
  command.mockImplementation(async (...args) =>
    args[0] === `/proc/${process.pid}/cmdline`
      ? `${process.execPath}\0${userHome}/bin/ultimate.ts\0`
      : fs.readFile(...args),
  )
  ps.mockResolvedValue({ stdout: `node ${userHome}/bin/ultimate.ts`, stderr: '' })
  db.exec('ROLLBACK')
  await expect(actions.stop({ url }, ctx)).rejects.toThrow('Cannot verify')
  expect(kill).not.toHaveBeenCalled()
  db.exec('BEGIN EXCLUSIVE')
  expect(await actions.stop({ url }, ctx)).toEqual({ stopped: true, name: sibling.name })
  expect(kill).toHaveBeenCalledWith(process.pid, 'SIGTERM')
})

it('gates forwarded calls on the destination and rewrites a configured remote launch URL', async () => {
  const root = await folder('checkout')
  const args = { mode: 'existing', path: root, remote: true }
  await expect(actions.start(args, ctx)).rejects.toThrow('Remote launch is disabled')
  await configure({ launcher: { allowRemote: false } })
  await expect(actions.start(args, ctx)).rejects.toThrow('allowRemote')
  await configure({ launcher: { allowRemote: true } })
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof globalThis.fetch>(async () => systemEvent(root)),
  )
  expect(await actions.start(args, ctx)).toMatchObject({ root, url })
  await configure({ remotes: { 'other-machine': { relay: 'https://other.example.test:4750' } } })
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockImplementation(async () =>
      Response.json({ result: { name: 'remote', root: '/remote', url, tailnetPort: 4800 } }),
    )
  vi.stubGlobal('fetch', fetch)
  expect(await actions.wake({ root: '/remote', machine: 'other-machine' }, ctx)).toMatchObject({
    url: 'https://other.example.test:4800',
    machine: 'other-machine',
  })
  expect(fetch.mock.calls[0][0]).toBe(
    'https://other.example.test:4750/api/extensions/launcher/actions/wake',
  )
  expect(JSON.parse(fetch.mock.calls[0][1]?.body as string)).toEqual({
    args: { root: '/remote', remote: true },
  })
  expect(new Headers(fetch.mock.calls[0][1]?.headers).get('x-ultimate-source')).toBe('agent')
  const personCtx = { ...ctx, by: { source: 'person' as const } }
  await actions.start(
    { mode: 'new', name: 'remote-app', prompt: 'hello', machine: 'other-machine' },
    personCtx,
  )
  expect(new Headers(fetch.mock.calls[1][1]?.headers).get('x-ultimate-source')).toBe('person')
})

it('refuses new and clone when projectsDir points inside ~/.ultimate directly or via symlink', async () => {
  await configure({ launcher: { projectsDir: join(userHome, '.ultimate', 'nested') } })
  await expect(actions.start({ mode: 'new', name: 'escape' }, ctx)).rejects.toThrow('~/.ultimate')
  await expect(stat(join(userHome, '.ultimate', 'nested'))).rejects.toMatchObject({
    code: 'ENOENT',
  })
  const link = join(userHome, 'private-link')
  await symlink(join(userHome, '.ultimate'), link)
  await configure({ launcher: { projectsDir: link } })
  await expect(
    actions.start({ mode: 'clone', url: 'https://example.test/org/escape.git' }, ctx),
  ).rejects.toThrow('~/.ultimate')
  await expect(stat(join(userHome, '.ultimate', 'escape'))).rejects.toMatchObject({
    code: 'ENOENT',
  })
})
