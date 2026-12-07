import type {
  ConversationId,
  JsonObject,
  ConversationDocToken,
  Tx,
} from '@earendil-works/pi-durable'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { mkdir, readdir, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import type { Context } from '@earendil-works/chord/context'
import { withAbortSignal } from '@earendil-works/chord/context'
import { defineTask, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import { debounce, deadline } from '../../lib/timers.shared.ts'
import { exec } from '../../lib/exec.ts'
import { git, slowGitTimeoutMs } from '../../lib/git.ts'
import { ignoring, isMissing, overshadowed, retriedLater } from '../../lib/errors.shared.ts'
import { needsRestart as restartNeeded } from '../../lib/layers.ts'
import { formatDuration } from '../../lib/format.shared.ts'
import { runGroup, sweepPidFiles } from '../../lib/process-group.ts'
import { landingWeight } from '../../lib/token-weight.ts'
import { formatStaleRef, projectFiles, staleRefs, touchedBy } from '../../lib/stale-refs.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { CheckRan, SubmissionFailed, SubmissionLanded } from './api.ts'
import { setup } from './setup.ts'
import { addCheckout, treePath } from './tree.ts'
import type {
  CheckedIntegration,
  Landed,
  LanderEntry,
  LanderOutcome,
  QueueEntry,
  WorkspaceIndex,
} from './types.ts'
import { LanderLog } from './entries.shared.ts'
import { restartBadge, restartLine } from './restart.shared.ts'
import { LanderReportEntry } from './refs.ts'

const recentSubmitCardOutcomeLimit = 50
export async function landerPath(home: string, source: string, settings: JsonObject) {
  const configured = await treePath(settings, landerName(source))
  if (configured) return configured
  await mkdir(join(home, 'lander'), { recursive: true })
  return join(await realpath(join(home, 'lander')), landerHash(source))
}
const landerHash = (source: string) =>
  createHash('sha256').update(source).digest('hex').slice(0, 12)
const landerName = (source: string) => `ult-lander-${landerHash(source)}`
type SerializeSourceWrites = <T>(source: string, operation: () => Promise<T>) => Promise<T>
export async function landerCheckout(
  home: string,
  source: string,
  settings: JsonObject,
  serializeSourceWrites: SerializeSourceWrites,
  tip = 'HEAD',
) {
  const path = await landerPath(home, source, settings)
  return serializeSourceWrites(source, async () => {
    const registered = (await git(source, 'worktree', 'list', '--porcelain'))
      .split('\n\n')
      .some((entry) => entry.split('\n').includes(`worktree ${path}`))
    if (!registered) {
      await rm(path, { recursive: true, force: true })
      await git(source, 'worktree', 'prune')
      await addCheckout(settings, source, path, landerName(source), ['--detach', tip])
    }
    return path
  })
}
export const log = (
  tx: Tx,
  id: ConversationId,
  entry: Pick<
    QueueEntry,
    'id' | 'conversationId' | 'tip' | 'target' | 'at' | 'divergence' | 'subject' | 'steps'
  >,
  data: Omit<LanderEntry, 'submission' | 'conversationId' | 'tip' | 'target' | 'at'>,
) => {
  const at = Date.now()
  if (data.step)
    entry.steps.push({
      step: data.step,
      at,
      ...(data.runs ? { runs: data.runs } : {}),
      ...(data.check ? { check: data.check } : {}),
    })
  return tx.appendEntry(LanderLog, id, {
    data: {
      submission: entry.id,
      conversationId: entry.conversationId,
      tip: entry.tip,
      target: entry.target,
      at,
      sourceEntry: entry.at,
      divergence: entry.divergence,
      ...(entry.subject && (data.step === 'queued' || data.step === 'started' || data.outcome)
        ? { subject: entry.subject }
        : {}),
      ...data,
    },
  })
}
const starterLine = (
  branch: ConversationId,
  sha: string,
  outcome: WorkspaceIndex['results'][string],
) =>
  [
    `#${branch}${outcome.subject?.title ? ` ${outcome.subject.title}` : ''} ${outcome.commits?.length ? `landed as ${sha.slice(0, 7)} on ${outcome.target}` : `had nothing new to land on ${outcome.target}`}`,
    ...(outcome.pushed ? [`pushed`] : []),
    ...(outcome.reason ? [outcome.reason] : []),
    ...(outcome.needsRestart ? [restartBadge(outcome)] : []),
    ...(outcome.flaky?.length ? [`flaky: ${outcome.flaky.join(', ')}`] : []),
    ...(outcome.refs?.length ? [`${outcome.refs.length} stale references`] : []),
  ]
    .join(' · ')
    .replace(/\s*\n\s*/g, ' ')

type Host = Pick<
  ExtensionHost,
  | 'home'
  | 'ultimateRoot'
  | 'harness'
  | 'projectSettings'
  | 'doc'
  | 'metadata'
  | 'notice'
  | 'emit'
  | 'extensions'
>
type Seconds = number
type Check = { command: string; timeout?: Seconds }
type ConcurrentCheckGroup = Check[]
type Settings = {
  checks: (Check | ConcurrentCheckGroup)[]
  push?: string
  rebase?: boolean
}
const maxTargetMoveAttempts = 3
type CheckLimits = { stall: Seconds; total: Seconds }
const defaultCheckLimitsSeconds: CheckLimits = { stall: 2 * 60, total: 10 * 60 }
export const limitsFor = (check: Check, limits: CheckLimits): CheckLimits =>
  check.timeout === undefined
    ? limits
    : { stall: Math.min(limits.stall, check.timeout), total: check.timeout }
const vitestFailureLine = /^\s*(FAIL|×|✗)\s/

export const checkPids = (home: string) => join(home, 'lander-checks')
export const sweepChecks = async (home: string) => {
  const isResumedProcessCheck = (name: string) => name.startsWith(`${process.pid}-`)
  await sweepPidFiles(checkPids(home), isResumedProcessCheck)
  const names = await readdir(checkTemp(home)).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  for (const name of names)
    if (!name.startsWith(`${process.pid}-`))
      await rm(join(checkTemp(home), name), { recursive: true, force: true })
}
export const checkTemp = (home: string) => join(tmpdir(), `ultimate-lander-${landerHash(home)}`)

export async function runLanderCheck(
  path: string,
  command: string,
  context: Context,
  pids: string,
  temp: string,
  limits: CheckLimits = defaultCheckLimitsSeconds,
  base?: string,
): Promise<CheckRun> {
  const tmp = createTempBeforeWatchdog(temp)
  let output = ''
  let partial = ''
  const failed = new Set<string>()
  let stopped: string | undefined
  const watchdog = new AbortController()
  const signal = AbortSignal.any([
    watchdog.signal,
    ...(context.abortSignal ? [context.abortSignal] : []),
  ])
  const stop = (reason: string) => {
    if (signal.aborted) return
    stopped = reason
    watchdog.abort()
  }
  const stalled = () =>
    stop(`Stalled: no output for ${formatDuration(limits.stall * 1000)}, stopped`)
  const stallDeadline = debounce(limits.stall * 1000, stalled)
  stallDeadline()
  const cancelTotal = deadline(limits.total * 1000, () =>
    stop(`Timed out after ${formatDuration(limits.total * 1000)}`),
  )
  const report = (reason: string, heading: string) => {
    const tests = [...failed].slice(-20)
    const failedFiles = [...failed]
      .filter((test) => test.startsWith('FAIL'))
      .map((test) => test.slice('FAIL'.length).replace(/\s+/g, ' ').trim())
    return {
      failure: [reason, ...(tests.length ? [heading, ...tests] : []), output].join('\n').trim(),
      cause: [reason, ...failedFiles.slice(0, 5)].join(': '),
    }
  }
  const onOutput = (text: string) => {
    output = (output + text).slice(-3000)
    const split = (partial + text).split('\n')
    partial = split.pop()!.slice(-1000)
    for (const line of split) {
      const plain = stripVTControlCharacters(line).trim()
      if (vitestFailureLine.test(plain)) failed.add(plain.slice(0, 300))
    }
    stallDeadline()
  }
  try {
    let exit: Awaited<ReturnType<typeof runGroup>>
    try {
      exit = await runGroup('/bin/bash', ['-c', command], {
        cwd: path,
        env: { ...process.env, TMPDIR: tmp, ...(base && { ULTIMATE_LANDER_BASE: base }) },
        pidFile: join(pids, `${process.pid}-${randomUUID()}.pid`),
        signal,
        grace: 2000,
        onOutput,
      })
    } catch (error) {
      context.abortSignal?.throwIfAborted()
      return { failure: `${output}\n${String(error)}`.trim(), cause: String(error) }
    }
    context.abortSignal?.throwIfAborted()
    if (stopped) return { ...report(stopped, 'Failed tests so far:'), timedOut: true }
    if (exit.outOfMemory) return report(`Out of memory: exit ${exit.code}`, 'Failed tests so far:')
    if (exit.code !== 0) return report(`exit ${exit.code}`, 'Failed tests:')
    const last = lines(stripVTControlCharacters(output)).findLast((line) => line.trim())
    return { summary: last?.trim().slice(0, 200) }
  } finally {
    stallDeadline.cancel()
    cancelTotal()
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(
      retriedLater,
    )
  }
}

type CheckRun =
  | { failure?: undefined; summary?: string; timedOut?: undefined }
  | { failure: string; cause: string; summary?: undefined; timedOut?: boolean }

function createTempBeforeWatchdog(temp: string) {
  mkdirSync(temp, { recursive: true })
  return mkdtempSync(join(temp, `${process.pid}-`))
}

const parseCheck = (value: unknown): Check | undefined => {
  if (typeof value === 'string') return { command: value }
  if (!value || typeof value !== 'object') return undefined
  const { command, timeout } = value as { command?: unknown; timeout?: unknown }
  if (typeof command !== 'string') return undefined
  if (timeout === undefined) return { command }
  return typeof timeout === 'number' && timeout > 0 ? { command, timeout } : undefined
}
export const landerSettings = async (host: Pick<Host, 'projectSettings'>): Promise<Settings> => {
  const lander = (await host.projectSettings()).lander as
    | { checks?: unknown; push?: unknown; rebase?: unknown }
    | undefined
  const entries = lander?.checks ?? []
  const checks = Array.isArray(entries)
    ? entries.map((entry) =>
        Array.isArray(entry)
          ? entry.length > 0
            ? entry.map(parseCheck)
            : [undefined]
          : parseCheck(entry),
      )
    : undefined
  if (!checks?.every((group) => (Array.isArray(group) ? group.every(Boolean) : group)))
    throw new Error(
      'lander.checks must be an array of checks or check groups; a check is a command or { "command", "timeout" } with timeout in seconds',
    )
  if (lander?.push !== undefined && typeof lander.push !== 'string')
    throw new Error('lander.push must be a remote name')
  if (lander?.rebase !== undefined && typeof lander.rebase !== 'boolean')
    throw new Error('lander.rebase must be a boolean')
  const pushOutsidePreview =
    lander?.push && !process.env.ULTIMATE_PREVIEW_BRANCH ? lander.push : undefined
  return {
    checks: checks as Settings['checks'],
    ...(pushOutsidePreview ? { push: pushOutsidePreview } : {}),
    ...(lander?.rebase ? { rebase: true } : {}),
  }
}
const isAncestor = (cwd: string, ancestor: string, descendant: string) =>
  git(cwd, 'merge-base', '--is-ancestor', ancestor, descendant).then(
    () => true,
    (error: { code?: unknown }) => {
      if (error.code === 1) return false
      throw error
    },
  )
export const contains = (cwd: string, ancestor: string, descendant: string) =>
  isAncestor(cwd, ancestor, descendant).catch(() => false)
const lines = (text: string) => text.split('\n').filter(Boolean)
const failure = (error: unknown) => {
  const output = error as Error & { stdout?: string; stderr?: string }
  return `${output.stdout ?? ''}${output.stderr ?? ''}${output.stdout || output.stderr ? '' : output.message}`
    .trim()
    .slice(-3000)
}
const remote = (cwd: string, signal: AbortSignal, ...args: string[]) =>
  git({ cwd, signal, timeout: slowGitTimeoutMs }, ...args)
const rewriteTree = (cwd: string, ...args: string[]) =>
  git({ cwd, timeout: slowGitTimeoutMs }, ...args)

class UnconfirmedLanding extends Error {}
class PushDestinationChanged extends Error {}

async function fetchTarget(checkout: string, signal: AbortSignal, location: string, ref: string) {
  const advertised = await remote(checkout, signal, 'ls-remote', '--', location, ref)
  const tip = lines(advertised)
    .map((line) => line.split('\t'))
    .find(([, name]) => name === ref)?.[0]
  if (!tip) return undefined
  await remote(
    checkout,
    signal,
    'fetch',
    '-q',
    '--no-tags',
    '--no-write-fetch-head',
    '--',
    location,
    tip,
  )
  return tip
}
const landedOutcome = (landed: Landed): LanderOutcome => ({
  outcome: 'landed',
  sha: landed.sha,
  base: landed.base,
  commits: landed.commits,
  paths: landed.paths,
  flaky: landed.flaky,
  ...(landed.refs?.length ? { refs: landed.refs } : {}),
  ...(landed.weight ? { weight: landed.weight } : {}),
})
type CommittedDeliveryDecision = {
  phase: 'deliver'
  id: string
  conversationId: ConversationId
  headline: string
  outcome: WorkspaceIndex['results'][string]
  concluded: boolean
  superseded?: true
  starter?: ConversationId
}
type ConcludedBranchRelease = { phase: 'release'; conversationId: ConversationId }

type BranchReportHeldAsNote = ConversationId
type UnderwayReportPhase = {
  phase: 'report'
  id: string
  conversationId: BranchReportHeldAsNote
  text: string
  headline: string
  outcome: WorkspaceIndex['results'][string]
}

type State =
  | { phase: 'next' }
  | { phase: 'land'; id: string; attempt: number; pushRetried?: boolean }
  | UnderwayReportPhase
  | CommittedDeliveryDecision
  | ConcludedBranchRelease

export async function hasPendingLanderReport(tx: Tx, index: WorkspaceIndex, id: ConversationId) {
  for (const taskId of Object.values(index.landers)) {
    const state = (await tx.task(taskId))?.state
    if (!state || state.status === 'terminal') continue
    const checkpoint = state.checkpoint as State | undefined
    if (checkpoint?.phase === 'report' && checkpoint.conversationId === id) return true
  }
  return false
}

export function ownsLatestSubmission(
  index: WorkspaceIndex,
  branch: ConversationId,
  id: string,
  outcome = index.results[id],
) {
  const workspace = index.items[String(branch)]
  if (!workspace) return false
  if (workspace.latestSubmission !== undefined) return workspace.latestSubmission === id
  if (index.queue.some((item) => item.conversationId === branch)) return false
  const queuedAt = outcome?.steps.find((step) => step.step === 'queued')?.at
  return (
    queuedAt === undefined ||
    !Object.values(index.results).some(
      (result) =>
        result.conversationId === branch &&
        result.outcome === 'withdrawn' &&
        result.steps.some((step) => step.step === 'queued' && step.at >= queuedAt),
    )
  )
}

export function createLander(
  host: Host,
  Workspaces: ConversationDocToken<WorkspaceIndex>,
  serializeSourceWrites: SerializeSourceWrites,
  after: {
    starter: (id: ConversationId, context: Context) => Promise<ConversationId | undefined>
    working: (tx: Tx, id: ConversationId) => Promise<boolean>
    conclude: (tx: Tx, id: ConversationId) => Promise<void>
    release: (id: ConversationId, context: Context) => Promise<unknown>
  },
  limits: CheckLimits = defaultCheckLimitsSeconds,
) {
  async function resetTrackedIntegration(source: string, tip: string) {
    const path = await landerCheckout(
      host.home,
      source,
      await host.projectSettings(),
      serializeSourceWrites,
      tip,
    )
    const rebaseState = await git(
      path,
      'rev-parse',
      '--path-format=absolute',
      '--git-path',
      'rebase-merge',
    )
    if (await readdir(rebaseState).then(() => true, ignoring(isMissing)))
      await rewriteTree(path, 'rebase', '--abort')
    await rewriteTree(path, 'cherry-pick', '--quit')
    await rewriteTree(path, 'reset', '--hard', '-q')
    await rewriteTree(path, 'checkout', '-q', '--detach', '--force', tip)
    await rewriteTree(path, 'clean', '-fdq')
    return path
  }

  const Lander = defineTask<{ source: string }, State, null>({
    name: 'workspaces.lander',
    version: 1,
    initial: () => ({ phase: 'next' }),
    phases: {
      next: (task, runtime, context) =>
        runtime.commit(async (tx) => {
          const index = await tx.doc(Workspaces, ROOT_CONVERSATION_ID)
          const entry = index.queue.find((item) => item.source === task.input.source)
          if (!entry) {
            delete index.landers[task.input.source]
            return { status: 'terminal', outcome: { status: 'completed', result: null } }
          }
          entry.state = 'landing'
          await log(tx, runtime.conversationId, entry, { step: 'started' })
          return { status: 'running', checkpoint: { phase: 'land', id: entry.id, attempt: 1 } }
        }, context),
      land: async (task, runtime, context) => {
        const { id, attempt, pushRetried } = task.state.checkpoint
        const { signal } = runtime
        const index = (await runtime.snapshot(Workspaces, ROOT_CONVERSATION_ID, context))!
        const entry = index.queue.find((item) => item.id === id)!
        const step = (
          text: string,
          {
            runs,
            result,
            output,
            ran,
          }: {
            runs?: string
            result?: LanderEntry['check']
            output?: string
            ran?: { ms: number; timedOut?: boolean }
          } = {},
        ) =>
          runtime.commit(async (tx) => {
            const saved = (await tx.doc(Workspaces, ROOT_CONVERSATION_ID)).queue.find(
              (item) => item.id === id,
            )!
            saved.step = text
            await log(tx, runtime.conversationId, saved, {
              step: text,
              ...(runs ? { runs } : {}),
              ...(result ? { check: result } : {}),
              ...(output ? { output } : {}),
            })
            if (result && ran)
              await host.emit(tx, CheckRan, {
                submission: id,
                command: result.command,
                result: ran.timedOut ? 'timeout' : result.result,
                ms: Math.round(ran.ms),
              })
          }, context)
        const commitLandingOutcome = (text: string, outcome: LanderOutcome, sha = outcome.sha) =>
          runtime.commit(async (tx) => {
            const draft = await tx.doc(Workspaces, ROOT_CONVERSATION_ID)
            const steps = draft.queue.find((item) => item.id === id)!.steps
            draft.queue = draft.queue.filter((item) => item.id !== id)
            if (outcome.sha) {
              const workspace = draft.items[String(entry.conversationId)]
              workspace.landed = outcome.sha
              workspace.landedTip = entry.tip
            }
            draft.results[id] = {
              ...outcome,
              at: entry.at,
              divergence: entry.divergence,
              target: entry.target,
              tip: entry.tip,
              lander: runtime.conversationId,
              steps,
              conversationId: entry.conversationId,
              ...(entry.subject ? { subject: entry.subject } : {}),
            }
            for (const old of Object.keys(draft.results).slice(0, -recentSubmitCardOutcomeLimit))
              delete draft.results[old]
            await log(tx, runtime.conversationId, entry, outcome)
            if (outcome.outcome === 'failed')
              await host.emit(tx, SubmissionFailed, {
                submission: id,
                conversationId: entry.conversationId,
                target: entry.target,
                reason: outcome.reason ?? '',
              })
            if (outcome.outcome === 'landed') {
              const subject = entry.subject ?? {}
              const commits = (outcome.commits ?? []).map((commit) => {
                const space = commit.indexOf(' ')
                return { sha: commit.slice(0, space), subject: commit.slice(space + 1) }
              })
              await host.emit(tx, SubmissionLanded, {
                submission: id,
                conversationId: entry.conversationId,
                at: entry.at,
                sha: outcome.sha!,
                base: outcome.base!,
                target: entry.target,
                lander: runtime.conversationId,
                divergence: entry.divergence,
                title:
                  subject.title ?? (await tx.doc(host.metadata, entry.conversationId)).title ?? '',
                ...(subject.summary ? { summary: subject.summary } : {}),
                ...(subject.feature ? { feature: subject.feature } : {}),
                commits: commits.slice(0, 10),
                commitCount: commits.length,
                paths: (outcome.paths ?? []).slice(0, 8),
                ...(outcome.pushed ? { pushed: outcome.pushed } : {}),
                ...(outcome.local === false ? { local: false as const } : {}),
              })
            }
            return {
              status: 'running',
              checkpoint: {
                phase: 'report',
                id,
                conversationId: entry.conversationId,
                outcome: draft.results[id],
                headline: starterLine(entry.conversationId, sha ?? '', draft.results[id]),
                text: `[lander] Submission ${id} (#${entry.conversationId}, ${entry.tip.slice(0, 7)}) ${text}\nLog: lander conversation #${runtime.conversationId}.`,
              },
            }
          }, context)
        const summary = (landed: Landed, sha: string, how = '') =>
          [
            landed.commits.length
              ? `landed${how} as ${sha.slice(0, 7)} on ${entry.target}.`
              : `had nothing new to land on ${entry.target}.`,
            ...(landed.commits.length ? [`Commits:\n${landed.commits.join('\n')}`] : []),
            ...landed.flaky.map((command) => `Flaky: ${command}`),
            ...(landed.refs ?? []).map((ref) => `Stale reference: ${ref}`),
          ].join('\n')
        const fail = (reason: string, output?: string, hint?: string) =>
          commitLandingOutcome(
            `was not landed: ${[output ? `${reason}:\n${output}` : reason, hint].filter(Boolean).join('\n')}`,
            { outcome: 'failed', reason, ...(output ? { output } : {}), ...(hint ? { hint } : {}) },
          )
        const saveProgress = (update: Pick<QueueEntry, 'checked' | 'pushTarget'>) =>
          runtime.commit(async (tx) => {
            const saved = (await tx.doc(Workspaces, ROOT_CONVERSATION_ID)).queue.find(
              (item) => item.id === id,
            )!
            Object.assign(saved, update)
          }, context)
        const retry = (retried = pushRetried) =>
          runtime.commit(async (tx) => {
            const saved = (await tx.doc(Workspaces, ROOT_CONVERSATION_ID)).queue.find(
              (item) => item.id === id,
            )!
            if (
              saved.step?.startsWith('pushing to ') &&
              !saved.steps.some((row) => row.step === saved.step)
            )
              saved.steps.push({ step: saved.step, at: Date.now() })
            delete saved.checked
            return {
              status: 'running',
              checkpoint: {
                phase: 'land',
                id,
                attempt: attempt + 1,
                ...(retried ? { pushRetried: retried } : {}),
              },
            }
          }, context)
        const { source, target } = entry
        const targetRef = `refs/heads/${target}`
        const checkContext = withAbortSignal(signal, context)
        const localTip = () => git(source, 'rev-parse', targetRef)
        const retryMovedTarget = () =>
          attempt < maxTargetMoveAttempts
            ? retry()
            : fail(`${target} kept moving during ${maxTargetMoveAttempts} attempts.`)
        const legacyChecked =
          entry.checked && 'integrated' in entry.checked ? entry.checked : undefined
        let checked = entry.checked && 'landing' in entry.checked ? entry.checked : undefined
        let localWriteAttempted = false
        const gitUrlOutput = async (...args: string[]) =>
          (await exec('git', args, { cwd: source, timeout: 30000 })).stdout.replace(/\n$/, '')
        const pushDestinations = async (name: string, expected?: QueueEntry['pushTarget']) => {
          const urls = await gitUrlOutput('remote', 'get-url', '--push', '--all', name)
            .then(lines)
            .catch((error: { code?: number }) => {
              if (error.code === 2) return []
              throw error
            })
          const destination = `${name}/${target}`
          const fingerprint = createHash('sha256').update(JSON.stringify(urls)).digest('hex')
          if (
            expected &&
            (destination !== expected.destination || fingerprint !== expected.fingerprint)
          )
            throw new PushDestinationChanged(
              `Push URLs for ${name} changed. Check the remote branch before submitting again.`,
            )
          if (!urls.length) throw new Error(`Set a push URL for ${name} before landing`)
          return { name, urls, destination, fingerprint }
        }
        type Destinations = Awaited<ReturnType<typeof pushDestinations>>
        const expectedPush = entry.pushTarget ?? checked?.push
        const preparePush = async (name: string) => {
          const destinations = await pushDestinations(name, expectedPush)
          if (!entry.pushTarget) {
            const { destination, fingerprint } = destinations
            await saveProgress({ pushTarget: { destination, fingerprint } })
          }
          return destinations
        }
        const fetchUrl = (location: string) =>
          gitUrlOutput('ls-remote', '--get-url', '--', location)
        const fetchLocation = async (name: string, url: string) => {
          if ((await fetchUrl(url)) === url) return url
          const configured = await gitUrlOutput(
            'config',
            '--get-all',
            `remote.${name}.pushurl`,
          ).catch((error: { code?: number }) => {
            if (error.code !== 1) throw error
            return gitUrlOutput('config', '--get-all', `remote.${name}.url`)
          })
          for (const location of [name, ...lines(configured)])
            if ((await fetchUrl(location)) === url) return location
          throw new UnconfirmedLanding(
            `Could not confirm the push to ${name}: remove the conflicting fetch URL rewrite and resume the landing.`,
          )
        }
        const confirmPush = async (sha: string, destinations: Destinations) => {
          const applied = await Promise.all(
            destinations.urls.map(async (url) => {
              const location = await fetchLocation(destinations.name, url)
              const tip = await fetchTarget(source, signal, location, targetRef)
              if ((await fetchUrl(location)) !== url)
                throw new UnconfirmedLanding(
                  `The fetch URL for ${destinations.name} changed during confirmation. Verify its configuration and resume the landing.`,
                )
              return tip !== undefined && (await isAncestor(source, sha, tip))
            }),
          ).catch((error: unknown) => {
            signal.throwIfAborted()
            if (error instanceof UnconfirmedLanding) throw error
            throw new UnconfirmedLanding(
              `Could not confirm ${sha} on ${destinations.destination}`,
              { cause: error },
            )
          })
          await pushDestinations(destinations.name, destinations)
          if (applied.every(Boolean)) return 'all'
          return applied.some(Boolean) ? 'some' : 'none'
        }
        const push = async (destinations: Destinations, sha: string) => {
          await pushDestinations(destinations.name, destinations)
          const rejection = await remote(
            source,
            signal,
            'push',
            '-q',
            '--',
            destinations.name,
            `${sha}:${targetRef}`,
          ).then(() => undefined, failure)
          signal.throwIfAborted()
          await pushDestinations(destinations.name, destinations)
          return rejection
        }
        const landedReport = async (
          landed: Landed,
          pushed?: string,
          reason?: string,
          updatedLocal = true,
        ) => {
          const sha = landed.sha
          const needsRestart =
            updatedLocal &&
            (await realpath(source)) === (await realpath(host.ultimateRoot)) &&
            restartNeeded(landed.paths)
          const restartsItself =
            needsRestart &&
            !process.env.ULTIMATE_INSTANCE_OWNER &&
            host.extensions().some((extension) => extension.name === 'update' && extension.enabled)
          return commitLandingOutcome(
            [
              summary(landed, sha, entry.landed && !pushed && reason ? ' locally' : ''),
              pushed ? `Pushed to ${pushed}.` : reason ? undefined : 'Not pushed.',
              reason,
              ...(needsRestart ? [restartLine(restartsItself)] : []),
            ]
              .filter(Boolean)
              .join('\n'),
            {
              ...landedOutcome(landed),
              ...(pushed ? { pushed } : {}),
              ...(reason ? (updatedLocal ? { reason } : { hint: reason }) : {}),
              ...(!updatedLocal ? { local: false } : {}),
              ...(needsRestart ? { needsRestart } : {}),
              ...(restartsItself ? { restartsItself } : {}),
            },
          )
        }
        const recoverLegacyLanding = async (landed: Landed, name?: string) => {
          const destination = name ? `${name}/${target}` : `local ${target}`
          try {
            if (!(await isAncestor(source, landed.sha, await localTip())))
              return landedReport(
                landed,
                undefined,
                `Local ${target} no longer contains ${landed.sha}.`,
                false,
              )
            if (!name) return landedReport(landed)
            const destinations = await preparePush(name)
            await step(`pushing to ${name}`)
            if ((await confirmPush(landed.sha, destinations)) !== 'all') {
              const rejection = await push(destinations, landed.sha)
              if (
                rejection !== undefined &&
                (await confirmPush(landed.sha, destinations)) !== 'all'
              )
                return pushRetried
                  ? landedReport(landed, undefined, `Push failed: ${rejection}`)
                  : retry(true)
            }
            return landedReport(landed, destination)
          } catch (error) {
            signal.throwIfAborted()
            if (error instanceof PushDestinationChanged) return fail(error.message)
            return landedReport(
              landed,
              undefined,
              `Could not confirm it on ${destination}. ${failure(error)}`,
            )
          }
        }
        if (entry.landed && (entry.checked || entry.landed.pushed)) {
          const { landed } = entry
          return landedReport(
            landed,
            landed.pushed,
            landed.reason,
            !landed.reason?.includes(`Local ${target} was not fast-forwarded:`),
          )
        }
        try {
          const settings: Settings = checked?.push?.confirmed
            ? { checks: [] }
            : await landerSettings(host)
          const legacySha = legacyChecked?.integrated ?? entry.landed?.sha
          const landedLocally =
            !settings.push && legacySha && (await isAncestor(source, legacySha, await localTip()))
          if (!checked?.push && !landedLocally) {
            const prefix = 'pushing to '
            const savedStep = entry.step?.startsWith(prefix)
              ? entry.step
              : entry.steps.findLast((row) => row.step.startsWith(prefix))?.step
            const savedRemote = savedStep?.slice(prefix.length)
            if (legacyChecked && !savedRemote)
              return fail(
                'The legacy landing has no recorded push remote. Verify the destination and submit again.',
              )
            if (savedRemote && savedRemote !== settings.push)
              return fail(
                `The landing recorded a push to ${savedRemote}, but lander.push is ${settings.push ?? 'disabled'}. Verify the destination and submit again.`,
              )
          }
          if (!settings.push && expectedPush && !checked?.push?.confirmed && !landedLocally)
            return fail(
              `The landing recorded a push to ${expectedPush.destination}, but lander.push is disabled. Verify the destination and submit again.`,
            )
          if (entry.landed)
            return landedLocally
              ? landedReport(entry.landed)
              : recoverLegacyLanding(entry.landed, settings.push)
          const destinations = settings.push ? await preparePush(settings.push) : undefined
          if (checked?.push && !checked.push.confirmed && destinations) {
            const confirmation = await confirmPush(checked.landing.sha, destinations)
            if (confirmation === 'all') {
              checked = { ...checked, push: { ...checked.push, confirmed: true } }
              await saveProgress({ checked })
            } else if (confirmation === 'none') {
              checked = { landing: checked.landing }
            }
          }
          let checkedIntegration =
            legacyChecked ??
            (checked
              ? undefined
              : await runtime.memo<CheckedIntegration>(`prepared:${id}:${attempt}`, context))
          if (!checked && !checkedIntegration) {
            let mergedBeforeChecks = await runtime.memo<{
              base: string
              from?: string
              sha: string
            }>(`merged:${id}:${attempt}`, context)
            const path = await resetTrackedIntegration(
              source,
              mergedBeforeChecks?.sha ?? (await localTip()),
            )
            if (!mergedBeforeChecks) {
              await step('preparing')
              const from = await git(path, 'rev-parse', 'HEAD')
              let base = from
              const fetched = settings.push
                ? await fetchTarget(source, signal, settings.push, targetRef)
                : undefined
              const mergeOrReportConflict = async (
                commit: string,
                message: string,
                reason: string,
                hint: string,
              ) => {
                try {
                  await rewriteTree(path, 'merge', '--no-edit', '-m', message, commit)
                  return false
                } catch (error) {
                  const conflicts = await git(path, 'diff', '--name-only', '--diff-filter=U')
                  await rewriteTree(path, 'merge', '--abort').catch(overshadowed)
                  if (conflicts) await fail(reason, conflicts, hint)
                  else await fail(`merging ${commit.slice(0, 7)} failed`, failure(error))
                  return true
                }
              }
              if (settings.rebase) {
                if (fetched && (await isAncestor(path, from, fetched))) base = fetched
                else if (fetched && !(await isAncestor(path, fetched, from)))
                  return await fail(
                    `local ${target} and ${settings.push}/${target} have diverged`,
                    undefined,
                    `Reconcile local ${target} with ${settings.push}/${target}, then submit again.`,
                  )
                const { landedTip } = index.items[String(entry.conversationId)]
                if (landedTip && !(await contains(path, landedTip, entry.tip)))
                  return await fail(
                    `This branch no longer builds on its last landing (${landedTip.slice(0, 7)}). Rebase it onto ${target} and submit again.`,
                  )
                const start = landedTip ?? (await git(path, 'merge-base', base, entry.tip))
                const replay = lines(
                  await git(path, 'rev-list', '--reverse', '--parents', `${start}..${entry.tip}`),
                ).map((row) => row.split(' '))
                if (replay.some((commit) => commit.length > 2))
                  return await fail(
                    'the submitted range contains a merge commit',
                    undefined,
                    `Rebase or squash onto ${target}, then submit again.`,
                  )
                await step('rebasing')
                await rewriteTree(path, 'checkout', '-q', '--detach', base)
                try {
                  if (replay.length)
                    await remote(
                      path,
                      signal,
                      'cherry-pick',
                      '--ff',
                      '--allow-empty',
                      '--empty=drop',
                      ...replay.map(([sha]) => sha),
                    )
                } catch (error) {
                  signal.throwIfAborted()
                  const conflicts = await git(path, 'diff', '--name-only', '--diff-filter=U')
                  await rewriteTree(path, 'cherry-pick', '--abort').catch(overshadowed)
                  if (!conflicts) throw error
                  return await fail(
                    `it conflicts with ${target} in`,
                    conflicts,
                    `Rebase your workspace onto ${target}, resolve, verify and submit again.`,
                  )
                }
              } else {
                if (fetched && !(await isAncestor(path, fetched, 'HEAD'))) {
                  await step(`merging ${settings.push}/${target}`)
                  if (
                    await mergeOrReportConflict(
                      fetched,
                      `Merge ${settings.push}/${target}`,
                      `${settings.push}/${target} conflicts with local ${target}`,
                      `Reconcile ${settings.push}/${target} with local ${target}, then submit again.`,
                    )
                  )
                    return
                }
                await step('merging')
                if (
                  await mergeOrReportConflict(
                    entry.tip,
                    `Merge ${entry.tip.slice(0, 7)} from #${entry.conversationId} into ${target}\n\nUltimate-Conversation: ${entry.conversationId}`,
                    `it conflicts with ${target} in`,
                    `Merge ${target} into your workspace, resolve, verify and submit again.`,
                  )
                )
                  return
              }
              mergedBeforeChecks = await runtime.memo(
                `merged:${id}:${attempt}`,
                { base, from, sha: await git(path, 'rev-parse', 'HEAD') },
                context,
              )
            }
            const { base } = mergedBeforeChecks
            await step('setting up')
            await setup(source, path, await host.projectSettings(), signal)
            const flaky: string[] = []
            for (const [position, group] of settings.checks.entries()) {
              const members = Array.isArray(group) ? group : [group]
              const commands = members.map((check) => check.command)
              const run = (command: string, member: number) =>
                runLanderCheck(
                  path,
                  command,
                  checkContext,
                  checkPids(host.home),
                  checkTemp(host.home),
                  limitsFor(members[member], limits),
                  base,
                )
              const runCheckWithOneDurableRerun = async (command: string, member: number) => {
                const attemptMemoKey = `check:${id}:${attempt}:${Array.isArray(group) ? `${position}.${member}` : position}`
                const causeMemoKey = `${attemptMemoKey}:cause`
                let memoizedFirstRun =
                  (await runtime.memo<'passed' | 'failed'>(attemptMemoKey, context)) ??
                  ((await runtime.memo<string>(causeMemoKey, context)) ? 'failed' : undefined)
                if (!memoizedFirstRun) {
                  await step(`checking: ${command}`, { runs: command })
                  const began = performance.now()
                  const ran = await run(command, member)
                  const ms = performance.now() - began
                  const unmemoizedResult = ran.failure === undefined ? 'passed' : 'failed'
                  const logAttemptBeforeMemo = step
                  await logAttemptBeforeMemo(`checked: ${command}`, {
                    result: {
                      command,
                      result: unmemoizedResult,
                      ...(ran.summary ? { summary: ran.summary } : {}),
                    },
                    output: ran.failure,
                    ran: { ms, timedOut: ran.timedOut },
                  })
                  if (ran.failure !== undefined)
                    await runtime.memo(causeMemoKey, ran.cause, context)
                  memoizedFirstRun = await runtime.memo(attemptMemoKey, unmemoizedResult, context)
                }
                if (memoizedFirstRun === 'passed') return {}
                let rerun = await runtime.memo<{ failure?: string }>(
                  `${attemptMemoKey}:rerun`,
                  context,
                )
                if (!rerun) {
                  await step(`rerunning: ${command}`, { runs: command })
                  const began = performance.now()
                  const ran = await run(command, member)
                  const timing = { ms: performance.now() - began, timedOut: ran.timedOut }
                  if (ran.failure === undefined)
                    await step(`checked: ${command}`, {
                      result: {
                        command,
                        result: 'flaky',
                        ...(ran.summary ? { summary: ran.summary } : {}),
                      },
                      ran: timing,
                    })
                  else
                    await runtime.commit(async (tx) => {
                      await host.emit(tx, CheckRan, {
                        submission: id,
                        command,
                        result: ran.timedOut ? 'timeout' : 'failed',
                        ms: Math.round(timing.ms),
                      })
                    }, context)
                  rerun = await runtime.memo<{ failure?: string }>(
                    `${attemptMemoKey}:rerun`,
                    ran.failure === undefined ? {} : { failure: ran.failure },
                    context,
                  )
                }
                if (rerun.failure !== undefined) return { failure: rerun.failure }
                const cause = await runtime.memo<string>(causeMemoKey, context)
                return { flaky: cause ? `${command} · ${cause}` : command }
              }
              const settledCheckGroup = await Promise.allSettled(
                commands.map(runCheckWithOneDurableRerun),
              )
              const results = settledCheckGroup.map((outcome) => {
                if (outcome.status === 'rejected') throw outcome.reason
                return outcome.value
              })
              const failed = results.findIndex((result) => result.failure !== undefined)
              if (failed !== -1)
                return await fail(
                  `check failed twice: ${commands[failed]}`,
                  results[failed].failure,
                  'Fix it at its cause (a flaky test too: fix or delete it), verify and submit again.',
                )
              flaky.push(...results.flatMap((result) => result.flaky ?? []))
            }
            const checkedTreeChanged =
              (await git(path, 'rev-parse', 'HEAD')) !== mergedBeforeChecks.sha ||
              (await git(path, 'status', '--porcelain'))
            if (checkedTreeChanged)
              return await fail(
                'the integration checkout changed during checks',
                `${await git(path, 'log', '--oneline', '-3')}\n${await git(path, 'status', '--short')}`.trim(),
                'Submit again.',
              )
            const refs = touchedBy(
              staleRefs(path, await projectFiles(path)),
              lines(await git(path, 'diff', '--name-only', base, 'HEAD')),
            ).map(formatStaleRef)
            checkedIntegration = await runtime.memo<CheckedIntegration>(
              `prepared:${id}:${attempt}`,
              {
                base,
                from: mergedBeforeChecks.from ?? base,
                integrated: mergedBeforeChecks.sha,
                flaky,
                refs,
              },
              context,
            )
          }
          if (!checked) {
            const { base, from = base, integrated, flaky, refs } = checkedIntegration!
            try {
              const weight = await landingWeight(source, from, integrated)
              checked = {
                landing: {
                  sha: integrated,
                  base: from,
                  commits: lines(await git(source, 'log', '--oneline', `${from}..${integrated}`)),
                  paths: lines(await git(source, 'diff', '--name-only', from, integrated)),
                  flaky,
                  ...(refs?.length ? { refs } : {}),
                  ...(weight ? { weight } : {}),
                },
              }
            } catch (error) {
              signal.throwIfAborted()
              const landed = await isAncestor(source, integrated, await localTip()).catch(
                (cause: unknown) => {
                  signal.throwIfAborted()
                  throw new UnconfirmedLanding(`Could not read local ${target}`, { cause })
                },
              )
              if (landed)
                throw new UnconfirmedLanding(
                  `Could not read landing details for ${integrated}: ${failure(error)}`,
                  { cause: error },
                )
              throw error
            }
            if (landedLocally) return landedReport(checked.landing)
            if (legacyChecked && destinations) {
              const { destination, fingerprint } = destinations
              const confirmation = await confirmPush(integrated, destinations)
              if (confirmation !== 'none')
                checked.push = {
                  destination,
                  fingerprint,
                  ...(confirmation === 'all' ? { confirmed: true } : {}),
                }
            }
            if (!legacyChecked || checked.push?.confirmed) await saveProgress({ checked })
          }
          const { sha, base } = checked.landing
          if (!checked.push) {
            const current = await localTip()
            if (current !== base && current !== sha) {
              if (destinations) return fail(`${target} moved during checks; submit again.`)
              if (!(await isAncestor(source, sha, current))) return retryMovedTarget()
            }
          }

          if (destinations && !checked.push?.confirmed) {
            const { name, destination, fingerprint } = destinations
            await step(`pushing to ${name}`)
            checked = { ...checked, push: { destination, fingerprint } }
            await saveProgress({ checked })
            const rejection = await push(destinations, sha)
            if (rejection !== undefined) {
              const confirmation = await confirmPush(sha, destinations)
              if (confirmation === 'some')
                throw new UnconfirmedLanding(
                  `Only some destinations for ${destination} contain ${sha}`,
                )
              if (confirmation === 'none')
                return pushRetried
                  ? fail(`${destination} rejected the push`, rejection)
                  : retry(true)
            }
            checked = { ...checked, push: { destination, fingerprint, confirmed: true } }
            await saveProgress({ checked })
          }

          const pushed = checked.push?.destination
          const local = await serializeSourceWrites<{ moved?: boolean; refused?: string }>(
            source,
            async () => {
              const tip = await localTip()
              if (await isAncestor(source, sha, tip)) return {}
              if (tip !== base) return { moved: true }
              await step('fast-forwarding')
              const checkoutHoldingTargetBranch = (
                await git(source, 'worktree', 'list', '--porcelain')
              )
                .split('\n\n')
                .map((record) => record.split('\n'))
                .find((record) => record.includes(`branch ${targetRef}`))?.[0]
                .slice('worktree '.length)
              localWriteAttempted = true
              if (checkoutHoldingTargetBranch)
                await rewriteTree(checkoutHoldingTargetBranch, 'merge', '-q', '--ff-only', sha)
              else await git(source, 'update-ref', targetRef, sha, base)
              return {}
            },
          ).catch(async (error: unknown) => {
            signal.throwIfAborted()
            if (pushed) return { refused: failure(error) }
            if (!localWriteAttempted) throw error
            const tip = await localTip()
            if (await isAncestor(source, sha, tip)) return {}
            localWriteAttempted = false
            return tip === base ? { refused: failure(error) } : { moved: true }
          })
          if (!pushed) {
            if (local.moved) return retryMovedTarget()
            if (local.refused !== undefined)
              return fail(`The checkout of ${target} refused the fast-forward`, local.refused)
          }
          const reason = local.moved
            ? `Local ${target} was not fast-forwarded because the target moved.`
            : local.refused !== undefined
              ? `Local ${target} refused the fast-forward: ${local.refused}`
              : undefined
          return landedReport(checked.landing, pushed, reason, !reason)
        } catch (error) {
          signal.throwIfAborted()
          if (error instanceof PushDestinationChanged) return fail(error.message)
          if (
            error instanceof UnconfirmedLanding ||
            checked?.push ||
            localWriteAttempted ||
            legacyChecked ||
            (checked && entry.checked)
          ) {
            host.notice(
              `Lander submission ${id}: ${failure(error)}. Submit again or restart to resume the queue for ${target}.`,
            )
            throw error
          }
          if (entry.landed)
            return landedReport(entry.landed, undefined, `Push failed: ${failure(error)}`)
          return fail('it failed', failure(error))
        }
      },
      report: async (task, runtime, context) => {
        const { id, conversationId, text, headline, outcome } = task.state.checkpoint
        const branch = conversationId
        const entry = { kind: LanderReportEntry.kind, data: { id, outcome } }
        const next = { status: 'running', checkpoint: { phase: 'next' } } as const
        if (outcome.outcome === 'failed') {
          await (
            await runtime.conversation(branch, context)
          )?.submit(
            {
              type: 'input',
              content: text,
              entry,
              whenBusy: 'steer',
              requestId: `lander:${id}`,
            },
            context,
          )
          await runtime.commit(() => next, context)
          return
        }
        await (
          await host.harness().conversation(branch, context)
        )?.submit(
          {
            type: 'write',
            requestId: `lander:${id}`,
            entry: { ...entry, model: [{ role: 'user', content: text, timestamp: Date.now() }] },
          },
          context,
        )
        const starter = await after.starter(branch, context)
        await runtime.commit(async (tx) => {
          let concludedInThisCommit = false
          const index = await tx.doc(Workspaces, ROOT_CONVERSATION_ID)
          const ownsSubmission = ownsLatestSubmission(index, branch, id, outcome)
          if (ownsSubmission) {
            if (await after.working(tx, branch))
              index.items[String(branch)].landedOpen = { submission: id }
            else
              try {
                await after.conclude(tx, branch)
                concludedInThisCommit = true
              } catch (error) {
                host.notice(`Not concluding #${branch} after landing: ${String(error)}`)
              }
          }
          return {
            status: 'running',
            checkpoint: {
              phase: 'deliver',
              id,
              conversationId,
              headline,
              outcome,
              concluded: concludedInThisCommit,
              ...(!ownsSubmission ? { superseded: true } : {}),
              ...(starter !== undefined && starter !== branch ? { starter } : {}),
            },
          }
        }, context)
      },
      deliver: async (task, runtime, context) => {
        const {
          id,
          conversationId,
          headline,
          outcome,
          concluded: conclusionCommitted,
          superseded,
          starter,
        } = task.state.checkpoint
        const entry = { kind: LanderReportEntry.kind, data: { id, outcome } }
        const status = conclusionCommitted
          ? `#${conversationId} is concluded.`
          : superseded
            ? `#${conversationId} remains open.`
            : `#${conversationId} still has work under way; it reports when it stops and is concluded once a run ends with nothing under way.`
        const content = `${headline}\nDiverged: ${outcome.divergence}\n${status}`
        const to = starter === undefined ? undefined : await runtime.conversation(starter, context)
        await runtime.commit(async (tx) => {
          if (to && conclusionCommitted)
            await to.admit(tx, {
              type: 'input',
              content,
              entry,
              whenBusy: 'followUp',
              requestId: `lander:${id}`,
            })
          else if (to)
            await to.admit(tx, {
              type: 'write',
              requestId: `lander:${id}`,
              entry: { ...entry, model: [{ role: 'user', content, timestamp: Date.now() }] },
            })
          return {
            status: 'running',
            checkpoint: conclusionCommitted
              ? { phase: 'release', conversationId }
              : { phase: 'next' },
          }
        }, context)
      },
      release: async (task, runtime, context) => {
        await after
          .release(task.state.checkpoint.conversationId, context)
          .catch((error: unknown) => {
            context.abortSignal?.throwIfAborted()
            host.notice(
              `Releasing #${task.state.checkpoint.conversationId} failed: ${String(error)}`,
            )
          })
        await runtime.commit(() => ({ status: 'running', checkpoint: { phase: 'next' } }), context)
      },
    },
    abort: (task, runtime, context) =>
      runtime.commit(async (tx) => {
        const index = await tx.doc(Workspaces, ROOT_CONVERSATION_ID)
        if (index.landers[task.input.source] === task.id) delete index.landers[task.input.source]
        for (const item of index.queue)
          if (item.source === task.input.source) {
            item.state = 'queued'
            delete item.step
          }
        return { status: 'terminal', outcome: { status: 'aborted' } }
      }, context),
  })
  return Lander
}
