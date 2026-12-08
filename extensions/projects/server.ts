import { join } from 'node:path'
import { defineExtension } from '@earendil-works/pi-durable'
import { implementAction } from '../../lib/actions.ts'
import { rebuiltOnOpen, meansNone } from '../../lib/errors.shared.ts'
import { readJson, updateJson } from '../../lib/json-file.ts'
import { githubRepo, readGithubRepo } from '../../lib/project-identity.ts'
import type { GithubRepo } from '../../lib/project-identity.ts'
import { machineName, postAction, userConfiguredRemotes } from '../../lib/remote.ts'
import { within } from '../../lib/timers.shared.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { ListAction, PinAction } from './refs.ts'
import type { RunningProject } from './refs.ts'

const REMOTE_COUNTS_TIMEOUT_MS = 1_500
const MACHINE_READ_TIMEOUT_MS = 5_000
const MACHINE_FIRST_WAIT_MS = 2_000
const MACHINE_REFRESH_MS = 3_000
const MACHINE_RETRY_MS = 10_000

const HOUR = 60 * 60_000

type Stats = Pick<
  RunningProject,
  'busy' | 'waiting' | 'idle' | 'failed' | 'failingProviders' | 'behind' | 'brokenExtensions'
>

const count = (value: unknown) =>
  Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : undefined

function statsOf(answer: unknown): Stats {
  const status = (answer ?? {}) as {
    busy?: unknown
    idle?: unknown
    waiting?: unknown
    failures?: unknown
    providers?: unknown
    head?: { behind?: unknown }
    extensions?: unknown
  }
  const busy = count(status.busy)
  const waiting = count(status.waiting)
  if (busy === undefined) return {}
  const idle = count(status.idle)
  const behind = count(status.head?.behind)
  const failingProviders = Array.isArray(status.providers)
    ? (status.providers as ({ provider?: unknown; state?: unknown } | null)[]).flatMap((entry) =>
        entry?.state === 'failing' && typeof entry.provider === 'string' ? [entry.provider] : [],
      )
    : undefined
  return {
    busy,
    ...(waiting !== undefined && { waiting }),
    ...(idle !== undefined && { idle }),
    ...(Array.isArray(status.failures) && { failed: status.failures.length }),
    ...(failingProviders && { failingProviders }),
    ...(behind !== undefined && { behind }),
    ...(Array.isArray(status.extensions) && {
      brokenExtensions: (status.extensions as { error?: unknown }[]).filter(
        (extension) => typeof extension?.error === 'string',
      ).length,
    }),
  }
}

const statusArgs = () => ({ since: Date.now() - HOUR })

async function localStats(host: ExtensionHost, signal: AbortSignal): Promise<Stats> {
  return statsOf(await host.invoke('status', 'status', statusArgs(), signal).catch(meansNone))
}

async function timedRemoteStats(name: string, url: string, signal: AbortSignal): Promise<Stats> {
  return statsOf(
    await postAction(
      { url, label: name },
      'status',
      'status',
      statusArgs(),
      AbortSignal.any([signal, AbortSignal.timeout(REMOTE_COUNTS_TIMEOUT_MS)]),
    ).catch(meansNone),
  )
}

const repoCache = new Map<string, GithubRepo | null>()
const githubRepos = new Map<string, Promise<GithubRepo>>()
const pendingRepoReads = new Set<string>()
function cachedRepo(root: string | undefined) {
  if (!root) return undefined
  if (!pendingRepoReads.has(root)) {
    pendingRepoReads.add(root)
    rebuiltOnOpen(
      'a later project list reads the repository cache again',
      (async () => {
        const key = await githubRepo(root)
        let repo = key ? githubRepos.get(key) : undefined
        if (key && !repo) githubRepos.set(key, (repo = readGithubRepo(key)))
        repoCache.set(root, repo ? await repo : null)
        pendingRepoReads.delete(root)
      })(),
    )
  }
  return repoCache.get(root) ?? undefined
}

function checkoutName(name: string, root: string | undefined) {
  const worktree = /\/\.ultimate\/projects\/(.+)-[\da-f]{8}\/worktrees\/(\d+)$/.exec(root ?? '')
  return worktree ? `${worktree[1]} #${worktree[2]}` : name
}

async function tailnetPorts(host: ExtensionHost) {
  type Registry = { ports?: Record<string, { port?: unknown }> }
  const registryOrNoPorts = await readJson<Registry>(
    join(host.userHome, '.ultimate', 'tailscale.json'),
    {},
  ).catch((): Registry => ({}))
  const ports: Record<string, number> = {}
  for (const [root, entry] of Object.entries(registryOrNoPorts.ports ?? {}))
    if (typeof entry?.port === 'number') ports[root] = entry.port
  return ports
}

export async function list(
  host: ExtensionHost,
  signal: AbortSignal,
  local = false,
): Promise<RunningProject[]> {
  const [here, others] = await Promise.all([
    localList(host, signal),
    local ? [] : otherMachines(host).catch(meansNone),
  ])
  return [...here, ...(others ?? [])]
}

async function localList(host: ExtensionHost, signal: AbortSignal): Promise<RunningProject[]> {
  const tailnet = await tailnetPorts(host)
  return Promise.all(
    (await host.projects()).flatMap(({ name, root, running, current }) => {
      const processOrLockUrl = current ? host.system().process.url : running?.url
      if (!processOrLockUrl) return []
      return [
        (async () => {
          const repo = cachedRepo(root)
          return {
            name: checkoutName(name, root),
            url: processOrLockUrl,
            current,
            ...(repo && { repo: { name: repo.name, url: repo.url, visibility: repo.visibility } }),
            ...(root && tailnet[root] ? { tailnetPort: tailnet[root] } : {}),
            ...(current
              ? await localStats(host, signal)
              : await timedRemoteStats(name, processOrLockUrl, signal)),
          }
        })(),
      ]
    }),
  )
}

type Machine = { machine: string; entries: { name: string; url: string }[] }
type MachineRead = { at: number; projects?: RunningProject[]; read?: Promise<void> }
const machineReads = new Map<string, MachineRead>()

const originOf = (url: string) => {
  const parsed = URL.canParse(url) ? new URL(url) : undefined
  return parsed?.protocol === 'https:' || parsed?.protocol === 'http:' ? parsed.origin : undefined
}

async function otherMachines(host: ExtensionHost) {
  const remotes = (await userConfiguredRemotes(host)).flatMap((remote) => {
    const url = originOf(remote.url)
    return url ? [{ ...remote, url }] : []
  })
  if (remotes.length === 0) return []
  const self = await machineName(host)
  const machines = [
    ...Map.groupBy(
      remotes.filter((remote) => remote.machine !== self),
      (remote) => remote.machine,
    ),
  ].map(([machine, entries]): Machine => ({ machine, entries }))
  const lists = await Promise.all(machines.map(machineProjects))
  return lists.flat()
}

async function machineProjects(machine: Machine): Promise<RunningProject[]> {
  const cached = machineReads.get(machine.machine) ?? { at: 0 }
  const stale = Date.now() - cached.at >= (cached.projects ? MACHINE_REFRESH_MS : MACHINE_RETRY_MS)
  if (!cached.read && stale) {
    const read = readMachine(machine).then((answered) => {
      machineReads.set(machine.machine, { at: Date.now(), projects: answered })
    })
    machineReads.set(machine.machine, { ...cached, read })
    rebuiltOnOpen('the next rail poll reads the machine again', read)
    if (cached.at === 0)
      await within(MACHINE_FIRST_WAIT_MS, read, () => new Error('slow')).catch(meansNone)
  }
  return (
    machineReads.get(machine.machine)?.projects ??
    machine.entries.map((entry) => remoteEntry(machine.machine, entry, { offline: true }))
  )
}

const remoteEntry = (
  machine: string,
  entry: { name: string; url: string },
  state: { offline: true } | Stats,
): RunningProject => ({
  name: entry.name,
  url: entry.url,
  current: false,
  machine,
  ...state,
})

async function readMachine({ machine, entries }: Machine) {
  const listed = await Promise.any(
    entries.map(async (entry) => {
      const answer = await postAction(
        { url: entry.url, label: machine },
        'projects',
        'list',
        { local: true },
        AbortSignal.timeout(MACHINE_READ_TIMEOUT_MS),
      )
      if (!Array.isArray(answer)) throw new Error(`${machine} answered no project list`)
      return answer.flatMap(onMachine(machine, new URL(entry.url)))
    }),
  ).catch(meansNone)
  if (listed) return listed
  const counts = await Promise.all(
    entries.map((entry) =>
      timedRemoteStats(machine, entry.url, AbortSignal.timeout(MACHINE_READ_TIMEOUT_MS)),
    ),
  )
  if (counts.every((state) => state.busy === undefined)) return undefined
  return entries.map((entry, index) => remoteEntry(machine, entry, counts[index]))
}

function passedStats(project: Partial<RunningProject>): Stats {
  const { busy, waiting, idle, failed, failingProviders, behind, brokenExtensions } = project
  const providers =
    Array.isArray(failingProviders) &&
    failingProviders.every((provider) => typeof provider === 'string')
  return {
    ...(count(busy) !== undefined && { busy }),
    ...(count(waiting) !== undefined && { waiting }),
    ...(count(idle) !== undefined && { idle }),
    ...(count(failed) !== undefined && { failed }),
    ...(providers && { failingProviders }),
    ...(count(behind) !== undefined && { behind }),
    ...(count(brokenExtensions) !== undefined && { brokenExtensions }),
  }
}

const onMachine =
  (machine: string, reached: URL) =>
  (project: unknown): RunningProject[] => {
    const { name, tailnetPort, repo, ...rest } = (project ?? {}) as Partial<RunningProject>
    if (
      typeof name !== 'string' ||
      !Number.isInteger(tailnetPort) ||
      tailnetPort! < 1 ||
      tailnetPort! > 65_535 ||
      'machine' in rest
    )
      return []
    return [
      {
        name,
        url: `https://${reached.hostname}:${tailnetPort}`,
        current: false,
        machine,
        ...(repo && { repo }),
        ...passedStats(rest),
      },
    ]
  }

const sharedRailPinPath = (host: ExtensionHost) =>
  join(host.userHome, '.ultimate', 'projects-rail.json')
const readPin = async (path: string) => {
  const value = await readJson<{ pinned?: unknown }>(path, {})
  return { pinned: value.pinned === true }
}

export default function projects() {
  return defineExtension({ name: 'projects' })
}

export const pollActions = ['list', 'pin']

export const actions = {
  list: implementAction(ListAction, (args, { host, signal }) =>
    list(host, signal, (args as { local?: unknown } | null)?.local === true),
  ),
  pin: implementAction(PinAction, async (args, { host }) => {
    const pinned =
      args && typeof args === 'object' && !Array.isArray(args) ? args.pinned : undefined
    if (pinned !== undefined && typeof pinned !== 'boolean')
      throw new Error('pinned must be a boolean')
    const path = sharedRailPinPath(host)
    if (pinned !== undefined)
      await updateJson(path, readPin, (value) => {
        value.pinned = pinned
      })
    return readPin(path)
  }),
}
