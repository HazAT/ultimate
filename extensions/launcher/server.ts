import { lstat, mkdir, realpath, rm, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { ProjectTrustStore } from '@earendil-works/pi-coding-agent'
import { defineExtension } from '@earendil-works/pi-durable'
import { implementAction } from '../../lib/actions.ts'
import { ignoring, inProcess, isMissing, meansNone } from '../../lib/errors.shared.ts'
import { exec } from '../../lib/exec.ts'
import { readJson } from '../../lib/json-file.ts'
import { projectHome } from '../../lib/project-paths.ts'
import { decisionRoot } from '../../lib/project-setup.ts'
import { machineName, postAction, userConfiguredRemotes } from '../../lib/remote.ts'
import { readSettings, userSettingsPath } from '../../lib/settings.ts'
import { nextTurn, pace } from '../../lib/timers.shared.ts'
import type { ActionContext } from '../../server/actions.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import type { ProjectInfo } from '../../server/project.ts'
import { TailscaleApi } from '../tailscale/api.ts'
import { InstanceDriver } from './api.ts'
import { detachedDriver, requireDetachedHome, waitReady } from './driver.ts'
import {
  ConfigAction,
  RestartAction,
  StartAction,
  StopAction,
  StoppedAction,
  WakeAction,
} from './refs.ts'
import type {
  LaunchedInstance,
  RestartArgs,
  RestartResult,
  StartArgs,
  StopArgs,
  StopResult,
  WakeArgs,
} from './refs.ts'

const expand = (path: string, home: string) =>
  path === '~' ? home : path.startsWith('~/') ? join(home, path.slice(2)) : resolve(path)
const driverFor = (host: ExtensionHost) => host.want(InstanceDriver) ?? detachedDriver

async function settingsFor(host: ExtensionHost) {
  const { launcher } = await readSettings(userSettingsPath(host.userHome))
  if (
    launcher !== undefined &&
    (!launcher || typeof launcher !== 'object' || Array.isArray(launcher))
  )
    throw new Error('launcher in ~/.ultimate/settings.json must be an object')
  const { projectsDir, allowedRoots, allowRemote } = launcher ?? {}
  if (projectsDir !== undefined && (typeof projectsDir !== 'string' || !projectsDir.trim()))
    throw new Error('launcher.projectsDir must be a non-empty path in ~/.ultimate/settings.json')
  if (
    allowedRoots !== undefined &&
    (!Array.isArray(allowedRoots) ||
      allowedRoots.some((root) => typeof root !== 'string' || !root.trim()))
  )
    throw new Error('launcher.allowedRoots must be an array of paths in ~/.ultimate/settings.json')
  return {
    projectsDir: expand(projectsDir ?? join(host.userHome, 'Projects'), host.userHome),
    allowedRoots: (allowedRoots as string[] | undefined) ?? [host.userHome],
    allowRemote: allowRemote === true,
  }
}

type Settings = Awaited<ReturnType<typeof settingsFor>>

function pathInside(parent: string, path: string) {
  const from = relative(parent, path)
  return !!from && from !== '..' && !from.startsWith(`..${sep}`) && !isAbsolute(from)
}

async function canonicalIfExisting(path: string) {
  return (await realpath(path).catch(ignoring(isMissing))) ?? path
}

async function resolveThroughAncestor(path: string) {
  const tail: string[] = []
  let current = resolve(path)
  for (;;) {
    const resolved = await realpath(current).catch(ignoring(isMissing))
    if (resolved) return join(resolved, ...tail.toReversed())
    const parent = dirname(current)
    if (parent === current) return join(current, ...tail.toReversed())
    tail.push(basename(current))
    current = parent
  }
}

async function isForbiddenTarget(target: string, userHome: string) {
  const home = await realpath(userHome)
  const privateDir = join(home, '.ultimate')
  const privateRoot = await canonicalIfExisting(privateDir)
  return (
    target === resolve('/') ||
    [privateDir, privateRoot].some((dir) => target === dir || pathInside(dir, target))
  )
}

async function existingRoot(path: string, host: ExtensionHost, settings: Settings) {
  const root = await realpath(expand(path, host.userHome)).catch(ignoring(isMissing))
  if (!root || !(await stat(root)).isDirectory())
    throw new Error(`Not an existing project directory: ${path}; choose an existing folder`)
  const home = await realpath(host.userHome)
  const allowed = await Promise.all(
    settings.allowedRoots.map((dir) => canonicalIfExisting(expand(dir, host.userHome))),
  )
  if (
    root === home ||
    (await isForbiddenTarget(root, host.userHome)) ||
    !allowed.some((dir) => pathInside(dir, root))
  ) {
    throw new Error(
      `Cannot launch ${root}; choose a project inside launcher.allowedRoots and outside ~/.ultimate`,
    )
  }
  return root
}

function folderName(name: string | undefined) {
  if (!name?.trim() || name.length > 128 || /(^[.-])|[/\\\p{Cc}]|\.\./u.test(name))
    throw new Error(
      'Choose a folder name of 1–128 characters, without slashes, "..", control characters, or a leading dot or dash',
    )
  return name
}

const hostname =
  /^(?=.{1,253}$)(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)*[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i
const clonePath = /^[A-Za-z\d_/~.@%+-]+$/
function gitPath(url?: string) {
  const bad = () =>
    new Error(
      'Use an https://, ssh://, or git@host:path Git URL with a valid host and repository path',
    )
  if (!url || /[\s\p{Cc}\\]/u.test(url)) throw bad()
  const scp = /^git@([^:]+):(.+)$/.exec(url)
  const absolute = /^(https|ssh):\/\/([^/]+)(\/.+)$/.exec(url)
  if (scp && hostname.test(scp[1]) && !scp[2].startsWith('-') && clonePath.test(scp[2]))
    return scp[2]
  if (absolute && clonePath.test(absolute[3])) {
    const authority = /^(?:([a-z\d_][a-z\d_.-]*)@)?([^:]+)(?::([0-9]+))?$/i.exec(absolute[2])
    if (
      authority &&
      hostname.test(authority[2]) &&
      (!authority[1] || absolute[1] === 'ssh') &&
      (!authority[3] || (+authority[3] > 0 && +authority[3] < 65_536))
    )
      return absolute[3]
  }
  throw bad()
}

async function prepare(
  args: StartArgs,
  host: ExtensionHost,
  settings: Settings,
  signal: AbortSignal,
) {
  if (args.mode === 'existing') {
    if (!args.path) throw new Error('Choose an existing project directory with path')
    return existingRoot(args.path, host, settings)
  }
  const repository = args.mode === 'clone' ? gitPath(args.url) : undefined
  const name = folderName(args.name ?? (repository && basename(repository).replace(/\.git$/, '')))
  const dir = settings.projectsDir
  const resolvedDir = await resolveThroughAncestor(dir)
  if (
    (await isForbiddenTarget(resolvedDir, host.userHome)) ||
    (await isForbiddenTarget(join(resolvedDir, name), host.userHome))
  )
    throw new Error(
      `Cannot create projects inside ${resolvedDir}; set launcher.projectsDir outside ~/.ultimate`,
    )
  if (!pathInside(dir, resolve(dir, name))) throw new Error(`Choose a folder name inside ${dir}`)
  await mkdir(dir, { recursive: true })
  const parent = await realpath(dir)
  const target = join(parent, name)
  if (!pathInside(parent, target) || (await isForbiddenTarget(target, host.userHome)))
    throw new Error(`Choose a folder name inside ${parent} and outside ~/.ultimate`)
  if (await lstat(target).catch(ignoring(isMissing)))
    throw new Error(
      `${target} already exists; choose a different name or start the existing folder`,
    )
  await mkdir(target)
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' }
  try {
    if (repository) {
      await exec('git', ['-c', 'protocol.file.allow=never', 'clone', '--', args.url!, target], {
        cwd: parent,
        env: { ...env, GIT_ALLOW_PROTOCOL: 'https:ssh' },
        timeout: 120_000,
        signal,
      })
    } else {
      await exec('git', ['init'], { cwd: target, env, signal })
    }
  } catch (error) {
    await rm(target, { recursive: true, force: true }).catch(ignoring(isMissing))
    throw error
  }
  return target
}

function object(args: unknown): Record<string, unknown> {
  if (!args || typeof args !== 'object' || Array.isArray(args))
    throw new Error('Pass the launcher action arguments as an object')
  return args as Record<string, unknown>
}

function text(value: unknown, key: string) {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || value.includes('\0'))
    throw new Error(`${key} must be a string without NUL characters`)
  return value
}

function bool(value: unknown, key: string) {
  if (value === undefined) return undefined
  if (typeof value !== 'boolean') throw new Error(`${key} must be true or false`)
  return value
}

const routing = (args: Record<string, unknown>) => ({
  machine: text(args.machine, 'machine'),
  remote: bool(args.remote, 'remote'),
})
const targetArgs = (args: Record<string, unknown>) => ({
  ...routing(args),
  root: text(args.root, 'root'),
  url: text(args.url, 'url'),
})

async function remoteScope(
  host: ExtensionHost,
  args: { machine?: string; remote?: boolean },
  settings: Settings,
) {
  if (!args.remote && args.machine === undefined) return undefined
  const here = await machineName(host)
  if (args.remote && !settings.allowRemote)
    throw new Error(
      `Remote launch is disabled on ${here}; set "launcher": { "allowRemote": true } in ~/.ultimate/settings.json to allow it.`,
    )
  if (args.machine === undefined || args.machine === here) return undefined
  const entries = (await userConfiguredRemotes(host)).filter(
    (entry) => entry.machine === args.machine,
  )
  if (!entries.length)
    throw new Error(
      `Unknown machine ${args.machine}; add it to remotes in ~/.ultimate/settings.json`,
    )
  return entries
}

async function forward(
  action: 'start' | 'wake' | 'stop' | 'restart',
  entries: NonNullable<Awaited<ReturnType<typeof remoteScope>>>,
  { machine, ...args }: StartArgs | WakeArgs | StopArgs | RestartArgs,
  signal: AbortSignal,
  source: 'agent' | 'person',
) {
  let last: unknown
  for (const entry of entries) {
    signal.throwIfAborted()
    try {
      const answer = await postAction(
        { url: entry.url, label: entry.machine },
        'launcher',
        action,
        { ...args, remote: true },
        signal,
        { source },
      )
      if (action !== 'start' && action !== 'wake') return answer
      const result = answer as LaunchedInstance
      return {
        ...result,
        machine,
        ...(result.tailnetPort && {
          url: `https://${new URL(entry.url).hostname}:${result.tailnetPort}`,
        }),
      }
    } catch (error) {
      last = error
    }
  }
  throw new Error(
    `Launcher ${action} on ${machine} failed: ${last instanceof Error ? last.message : String(last)}`,
    { cause: last },
  )
}

async function findProject(
  host: ExtensionHost,
  { root, url }: { root?: string; url?: string },
  running = false,
) {
  if (!root && !url) throw new Error('Choose an Ultimate project by root or instance URL')
  const path = root && (await canonicalIfExisting(expand(root, host.userHome)))
  const found = (await host.projects()).find(
    (project) =>
      (!running || project.current || project.running) &&
      (path
        ? project.root === path
        : project.running?.url === url || (project.current && host.system().process.url === url)),
  )
  if (!found?.root)
    throw new Error(
      `No ${running ? 'running ' : 'known '}Ultimate project matches ${root ?? url}; refresh the project list`,
    )
  return { ...found, root: found.root }
}

function optionsFor(
  host: ExtensionHost,
  projectRoot: string,
  home = projectHome(projectRoot, host.userHome),
) {
  return { home, projectRoot, ultimateRoot: host.ultimateRoot }
}

async function publishedPort(
  host: ExtensionHost,
  root: string,
  home: string,
  corePid: number | undefined,
  signal: AbortSignal,
) {
  if (
    !host.want(TailscaleApi) &&
    !host.extensions().some((extension) => extension.name === 'tailscale' && extension.enabled)
  )
    return undefined
  type Registry = { ports?: Record<string, { port: number; owner?: string }> }
  const end = Date.now() + 5_000
  while (!signal.aborted && Date.now() < end) {
    const registry = await readJson<Registry>(
      join(host.userHome, '.ultimate', 'tailscale.json'),
      {},
    ).catch(meansNone)
    const mapping = registry?.ports?.[home] ?? registry?.ports?.[root]
    if (
      mapping &&
      Number.isInteger(mapping.port) &&
      mapping.port > 0 &&
      mapping.port < 65_536 &&
      (!mapping.owner || mapping.owner.split(':')[0] === String(corePid))
    )
      return mapping.port
    await pace(100, signal).catch(ignoring(() => signal.aborted))
  }
  return undefined
}

async function post(
  url: string,
  path: string,
  signal: AbortSignal,
  data?: { text: string },
  source?: 'agent' | 'person',
) {
  const response = await fetch(`${url}${path}`, {
    method: 'POST',
    headers: {
      Origin: new URL(url).origin,
      'Content-Type': 'application/json',
      ...(source && { 'X-Ultimate-Source': source }),
    },
    body: JSON.stringify(data ?? {}),
    signal,
    redirect: 'error',
  })
  if (!response.ok) {
    const body = await response.text()
    throw new Error(`${path} at ${url} failed (${response.status}): ${body.slice(0, 300)}`)
  }
  await response.body?.cancel()
}

async function launch(
  ctx: ActionContext,
  projectRoot: string,
  known?: ProjectInfo,
  prompt?: string,
): Promise<LaunchedInstance> {
  const { host, signal } = ctx
  const options = optionsFor(host, projectRoot, known?.home)
  const running = known?.running !== undefined || known?.current === true
  if (!running) await driverFor(host).start(options)
  const { url, corePid } = known?.current
    ? { url: host.system().process.url, corePid: process.pid }
    : await waitReady(options, { signal })
  const name =
    known?.name ??
    (await host.projects()).find((project) => project.root === projectRoot)?.name ??
    basename(projectRoot)
  const tailnetPort = await publishedPort(host, projectRoot, options.home, corePid, signal)
  const result = {
    name,
    root: projectRoot,
    url,
    ...(running && { alreadyRunning: true }),
    ...(tailnetPort && { tailnetPort }),
  }
  if (!prompt) return result
  try {
    const id = await postAction(
      { url, label: name },
      'subagents',
      'standing',
      { name: 'ultimate' },
      signal,
    )
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1)
      throw new Error('The instance did not return the @ultimate conversation ID')
    await post(
      url,
      `/api/conversations/${id}/submit`,
      signal,
      { text: prompt },
      ctx.by.source === 'agent' ? 'agent' : 'person',
    )
    return { ...result, promptSent: true }
  } catch (error) {
    return {
      ...result,
      promptSent: false,
      promptError: error instanceof Error ? error.message : String(error),
    }
  }
}

function afterResponse(why: string, work: () => Promise<void>) {
  nextTurn(() => inProcess(why, work()))
}

export default function launcherExtension(host: ExtensionHost) {
  host.want(InstanceDriver)
  host.want(TailscaleApi)
  return defineExtension({ name: 'launcher' })
}
export const pollActions = ['stopped']

export const actions = {
  config: implementAction(ConfigAction, async (_args, { host }) => {
    const { projectsDir, allowRemote } = await settingsFor(host)
    const here = await machineName(host)
    const remotes = new Set((await userConfiguredRemotes(host)).map((remote) => remote.machine))
    remotes.delete(here)
    const driver = host.want(InstanceDriver)
    return {
      projectsDir,
      allowRemote,
      driver: driver ? (driver.name ?? 'custom') : detachedDriver.name!,
      machines: [
        { name: here, current: true },
        ...[...remotes].map((name) => ({ name, current: false })),
      ],
    }
  }),
  stopped: implementAction(StoppedAction, async (_args, { host }) => {
    const projects = await Promise.all(
      (await host.projects()).map(async ({ root, name, home, openedAt, current, running }) => {
        if (
          !root ||
          current ||
          running ||
          !(await stat(root).catch(ignoring(isMissing)))?.isDirectory()
        )
          return undefined
        return { name, root, home, ...(openedAt !== undefined && { openedAt }) }
      }),
    )
    return projects
      .filter((project) => project !== undefined)
      .toSorted(
        (a, b) =>
          (b.openedAt ?? 0) - (a.openedAt ?? 0) ||
          a.name.localeCompare(b.name) ||
          a.root.localeCompare(b.root),
      )
  }),
  start: implementAction(StartAction, async (input, ctx) => {
    const { host, signal } = ctx
    const fields = object(input)
    const mode = fields.mode
    if (mode !== 'existing' && mode !== 'new' && mode !== 'clone')
      throw new Error('Choose mode: existing, new, or clone')
    const args = {
      ...routing(fields),
      mode,
      path: text(fields.path, 'path'),
      name: text(fields.name, 'name'),
      url: text(fields.url, 'url'),
      preTrust: bool(fields.preTrust, 'preTrust'),
      prompt: text(fields.prompt, 'prompt'),
    } satisfies StartArgs
    const settings = await settingsFor(host)
    const remote = await remoteScope(host, args, settings)
    const source = ctx.by.source === 'agent' ? 'agent' : 'person'
    if (remote) return (await forward('start', remote, args, signal, source)) as LaunchedInstance
    const root = await prepare(args, host, settings, signal)
    if (args.preTrust ?? mode !== 'clone')
      new ProjectTrustStore(join(host.userHome, '.ultimate')).set(decisionRoot(root), true)
    const known = (await host.projects()).find((project) => project.root === root)
    return launch(ctx, root, known, args.prompt?.trim())
  }),
  wake: implementAction(WakeAction, async (input, ctx) => {
    const { host, signal } = ctx
    const fields = object(input)
    const root = text(fields.root, 'root')
    if (!root) throw new Error('Choose a stopped project by root')
    const args = { ...routing(fields), root }
    const settings = await settingsFor(host)
    const remote = await remoteScope(host, args, settings)
    const source = ctx.by.source === 'agent' ? 'agent' : 'person'
    if (remote) return (await forward('wake', remote, args, signal, source)) as LaunchedInstance
    const project = await findProject(host, args)
    const canonical = await realpath(project.root)
    if (!(await stat(canonical)).isDirectory())
      throw new Error(`${canonical} is not a project directory; choose an existing project`)
    return launch(ctx, canonical, project)
  }),
  stop: implementAction(StopAction, async (input, { host, signal, by }) => {
    const fields = object(input)
    const args = { ...targetArgs(fields), self: bool(fields.self, 'self') }
    const remote = await remoteScope(host, args, await settingsFor(host))
    const source = by.source === 'agent' ? 'agent' : 'person'
    if (remote) return (await forward('stop', remote, args, signal, source)) as StopResult
    const project = await findProject(host, args, true)
    const { root, home, current, running, name } = project
    if (current && !args.self)
      throw new Error(`Stopping the current instance (${name}) requires { self: true }`)
    const stop = () => driverFor(host).stop({ projectRoot: root, home, ...running })
    if (current) afterResponse('the caller acknowledged shutdown before the instance stops', stop)
    else await stop()
    return { stopped: true, name }
  }),
  restart: implementAction(RestartAction, async (input, { host, signal, by }) => {
    const fields = object(input)
    const args = { ...targetArgs(fields), hard: bool(fields.hard, 'hard') }
    const remote = await remoteScope(host, args, await settingsFor(host))
    const source = by.source === 'agent' ? 'agent' : 'person'
    if (remote) return (await forward('restart', remote, args, signal, source)) as RestartResult
    const { root, home, current, running, name } = await findProject(host, args, true)
    if (!args.hard) {
      if (current)
        afterResponse('the caller acknowledged the core swap before it starts', async () => {
          const refusal = await host.restart(async () => {}, {
            drain: { reason: 'Restart requested' },
          })
          if (refusal) host.notice(refusal)
        })
      else await post(running!.url, '/api/restart', signal)
      return { restarted: true, mode: 'core' as const, name }
    }
    const driver = driverFor(host)
    const options = { ...optionsFor(host, root, home), ...running }
    if (current) {
      if (!driver.restart)
        throw new Error(
          'Cannot hard-restart this instance from itself without a driver that supports restart; use a core restart or restart from another instance',
        )
      afterResponse(
        'the process manager replaces the supervisor after acknowledging the request',
        () => driver.restart!(options),
      )
    } else {
      if (driver.restart) await driver.restart(options)
      else {
        if (driver === detachedDriver) requireDetachedHome(options)
        await driver.stop(options)
        await driver.start(options)
      }
      await waitReady(options, { signal })
    }
    return { restarted: true, mode: 'supervisor' as const, name }
  }),
}
