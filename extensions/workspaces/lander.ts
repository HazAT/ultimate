import type {
  ConversationId,
  JsonObject,
  ConversationDocToken,
  TaskRuntime,
  Tx,
} from '@earendil-works/pi-durable'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs'
import { mkdir, readdir, realpath, rm } from 'node:fs/promises'
import { availableParallelism, loadavg, tmpdir } from 'node:os'
import { isAbsolute, join, relative, sep } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { copyJson } from '@earendil-works/chord/json'
import type { Context } from '@earendil-works/chord/context'
import { withAbortSignal } from '@earendil-works/chord/context'
import { defineTask, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import { debounce, deadline, pace } from '../../lib/timers.shared.ts'
import { contains, git, slowGitTimeoutMs } from '../../lib/git.ts'
import { overshadowed, retriedLater } from '../../lib/errors.shared.ts'
import { needsRestart as restartNeeded } from '../../lib/layers.ts'
import { installOwed, installOwedPackages } from '../../lib/packages.ts'
import { formatAgo, formatDuration } from '../../lib/format.shared.ts'
import { runGroup, sweepPidFiles } from '../../lib/process-group.ts'
import { landingWeight } from '../../lib/token-weight.ts'
import { formatStaleRef, projectFiles, staleRefs, touchedBy } from '../../lib/stale-refs.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { CheckCache, CheckRan, SubmissionFailed, SubmissionLanded } from './api.ts'
import type { CachedCheckPass } from './api.ts'
import { setup } from './setup.ts'
import { addCheckout, listWorktrees, treePath } from './tree.ts'
import type { Landed, LanderEntry, LanderOutcome, QueueEntry, WorkspaceIndex } from './types.ts'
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
    const registered = (await listWorktrees(source)).some((tree) => tree.path === path)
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
    ...(outcome.refs?.length ? [`${outcome.refs.length} stale references`] : []),
  ]
    .join(' · ')
    .replace(/\s*\n\s*/g, ' ')

type Host = Pick<
  ExtensionHost,
  | 'home'
  | 'ultimateRoot'
  | 'projectRoot'
  | 'harness'
  | 'projectSettings'
  | 'doc'
  | 'metadata'
  | 'notice'
  | 'emit'
  | 'want'
>
type Seconds = number
type Check = { command: string; timeout?: Seconds }
type ConcurrentCheckGroup = Check[]
type Settings = {
  checks: (Check | ConcurrentCheckGroup)[]
  push?: string
  quietWait?: Seconds
}
const maxTargetMoveAttempts = 3
type CheckLimits = { stall: Seconds; total: Seconds }
const defaultCheckLimitsSeconds: CheckLimits = { stall: 2 * 60, total: 10 * 60 }
export const limitsFor = (check: Check, limits: CheckLimits): CheckLimits =>
  check.timeout === undefined
    ? limits
    : { stall: Math.min(limits.stall, check.timeout), total: check.timeout }
const vitestFailureLine = /^\s*(FAIL|×|✗)\s/
const queuedLine = 'Waiting for the whole test run'

const quietBeatMs = 15_000
export async function waitForQuietMachine(
  maxSeconds: Seconds,
  signal: AbortSignal,
  announce: (text: string) => Promise<unknown>,
  sample = () => ({ load: loadavg()[0], cores: availableParallelism() }),
) {
  const giveUpAt = Date.now() + maxSeconds * 1000
  let announced = false
  for (;;) {
    const { load, cores } = sample()
    if (load <= cores || Date.now() >= giveUpAt) return
    if (!announced)
      await announce(`waiting for a quieter machine (load ${Math.round(load)} / ${cores} cores)`)
    announced = true
    await pace(quietBeatMs, signal)
  }
}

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
  const timedOut = () => stop(`Timed out after ${formatDuration(limits.total * 1000)}`)
  let remainingMs = limits.total * 1000
  let countingSince: number | undefined = Date.now()
  let cancelTotal = deadline(remainingMs, timedOut)
  const countTotal = (waiting: boolean) => {
    if (waiting && countingSince !== undefined) {
      remainingMs -= Date.now() - countingSince
      countingSince = undefined
      cancelTotal()
    } else if (!waiting && countingSince === undefined) {
      countingSince = Date.now()
      cancelTotal = deadline(remainingMs, timedOut)
    }
  }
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
      if (plain) countTotal(plain.startsWith(queuedLine))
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
    const tail = output.trimEnd().split('\n').slice(-20).join('\n')
    const last = lines(stripVTControlCharacters(output)).findLast((line) => line.trim())
    return { summary: last?.trim().slice(0, 200), tail }
  } finally {
    stallDeadline.cancel()
    cancelTotal()
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(
      retriedLater,
    )
  }
}

type CheckRun =
  | { failure?: undefined; summary?: string; tail?: string; timedOut?: undefined }
  | { failure: string; cause: string; summary?: undefined; tail?: undefined; timedOut?: boolean }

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
    | { checks?: unknown; push?: unknown; quietWait?: unknown }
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
  const quietWait = lander?.quietWait
  if (quietWait !== undefined && !(typeof quietWait === 'number' && quietWait > 0))
    throw new Error('lander.quietWait must be a number of seconds above 0')
  const pushOutsidePreview =
    lander?.push && !process.env.ULTIMATE_PREVIEW_BRANCH ? lander.push : undefined
  return {
    checks: checks as Settings['checks'],
    ...(pushOutsidePreview ? { push: pushOutsidePreview } : {}),
    ...(quietWait ? { quietWait } : {}),
  }
}
const lines = (text: string) => text.split('\n').filter(Boolean)
const failure = (error: unknown) => {
  const output = error as Error & { stdout?: string; stderr?: string }
  return `${output.stdout ?? ''}${output.stderr ?? ''}${output.stdout || output.stderr ? '' : output.message}`
    .trim()
    .slice(-3000)
}
const installHint =
  'pnpm install failed in the host clone: run `pnpm install --frozen-lockfile` there before restarting.'
const remote = (cwd: string, signal: AbortSignal, ...args: string[]) =>
  git({ cwd, signal, timeout: slowGitTimeoutMs }, ...args)
const rewriteTree = (cwd: string, ...args: string[]) =>
  git({ cwd, timeout: slowGitTimeoutMs }, ...args)

type CheckedIntegration = {
  base: string
  integrated: string
  refs?: string[]
}
const landedOutcome = (landed: Landed): LanderOutcome => ({
  outcome: 'landed',
  sha: landed.sha,
  base: landed.base,
  commits: landed.commits,
  paths: landed.paths,
  ...(landed.refs?.length ? { refs: landed.refs } : {}),
  ...(landed.weight ? { weight: landed.weight } : {}),
})
const summary = (target: string, landed: Landed, sha: string, how = '') =>
  [
    landed.commits.length
      ? `landed${how} as ${sha.slice(0, 7)} on ${target}.`
      : `had nothing new to land on ${target}.`,
    ...(landed.commits.length ? [`Commits:\n${landed.commits.join('\n')}`] : []),
    ...(landed.refs ?? []).map((ref) => `Stale reference: ${ref}`),
  ].join('\n')
type CommittedDeliveryDecision = {
  phase: 'deliver'
  id: string
  conversationId: ConversationId
  headline: string
  outcome: WorkspaceIndex['results'][string]
  concluded: boolean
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

type LandRun = {
  id: string
  attempt: number
  pushRetried?: boolean
  entry: QueueEntry
  runtime: TaskRuntime<{ source: string }, State, null, object>
  context: Context
}

export async function hasPendingLanderReport(tx: Tx, index: WorkspaceIndex, id: ConversationId) {
  for (const taskId of Object.values(index.landers)) {
    const state = (await tx.task(taskId))?.state
    if (!state || state.status === 'terminal') continue
    const checkpoint = state.checkpoint as State | undefined
    if (checkpoint?.phase === 'report' && checkpoint.conversationId === id) return true
  }
  return false
}

export function createLander(
  host: Host,
  Workspaces: ConversationDocToken<WorkspaceIndex>,
  serializeSourceWrites: SerializeSourceWrites,
  after: {
    starter: (id: ConversationId, context: Context) => Promise<ConversationId | undefined>
    working: (tx: Tx, id: ConversationId) => Promise<boolean>
    conclude: (tx: Tx, id: ConversationId) => Promise<void>
    ownerIn: (tx: Tx, id: ConversationId) => Promise<ConversationId>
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
    await rewriteTree(path, 'reset', '--hard', '-q')
    await rewriteTree(path, 'checkout', '-q', '--detach', '--force', tip)
    await rewriteTree(path, 'clean', '-fdq')
    return path
  }

  const step = (
    run: LandRun,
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
    run.runtime.commit(async (tx) => {
      const saved = (await tx.doc(Workspaces, ROOT_CONVERSATION_ID)).queue.find(
        (item) => item.id === run.id,
      )!
      saved.step = text
      await log(tx, run.runtime.conversationId, saved, {
        step: text,
        ...(runs ? { runs } : {}),
        ...(result ? { check: result } : {}),
        ...(output ? { output } : {}),
      })
      if (result && ran)
        await host.emit(tx, CheckRan, {
          submission: run.id,
          command: result.command,
          result: ran.timedOut ? 'timeout' : result.result,
          ms: Math.round(ran.ms),
        })
    }, run.context)
  const commitLandingOutcome = (
    run: LandRun,
    text: string,
    outcome: LanderOutcome,
    sha = outcome.sha,
  ) =>
    run.runtime.commit(async (tx) => {
      const { id, entry, runtime } = run
      const draft = await tx.doc(Workspaces, ROOT_CONVERSATION_ID)
      const steps = draft.queue.find((item) => item.id === id)!.steps
      draft.queue = draft.queue.filter((item) => item.id !== id)
      if (outcome.sha) draft.items[String(entry.conversationId)].landed = outcome.sha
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
          title: subject.title ?? (await tx.doc(host.metadata, entry.conversationId)).title ?? '',
          ...(subject.summary ? { summary: subject.summary } : {}),
          ...(subject.feature ? { feature: subject.feature } : {}),
          commits: commits.slice(0, 10),
          commitCount: commits.length,
          paths: (outcome.paths ?? []).slice(0, 8),
          ...(outcome.pushed ? { pushed: outcome.pushed } : {}),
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
    }, run.context)
  const fail = async (run: LandRun, reason: string, output?: string, hint?: string) => {
    const landed = (await run.runtime.snapshot(
      Workspaces,
      ROOT_CONVERSATION_ID,
      run.context,
    ))!.queue.find((item) => item.id === run.id)?.landed
    const detail = [output ? `${reason}:\n${output}` : reason, ...(hint ? [hint] : [])].join('\n')
    const facts = {
      reason: landed ? `Push failed: ${reason}` : reason,
      ...(output ? { output } : {}),
      ...(hint ? { hint } : {}),
    }
    return landed
      ? commitLandingOutcome(
          run,
          `${summary(run.entry.target, landed, landed.sha, ' locally')}\nPush failed: ${detail}`,
          { ...landedOutcome(landed), ...facts },
        )
      : commitLandingOutcome(run, `was not landed: ${detail}`, { outcome: 'failed', ...facts })
  }
  const retry = (run: LandRun, retried = run.pushRetried) =>
    run.runtime.commit(
      () => ({
        status: 'running',
        checkpoint: {
          phase: 'land',
          id: run.id,
          attempt: run.attempt + 1,
          ...(retried ? { pushRetried: retried } : {}),
        },
      }),
      run.context,
    )
  const push = async (run: LandRun, settings: Settings, checkedCommit: string) => {
    if (!settings.push) return { text: 'Not pushed.' }
    const { source, target } = run.entry
    await step(run, `pushing to ${settings.push}`)
    try {
      await remote(
        source,
        run.runtime.signal,
        'push',
        '-q',
        settings.push,
        `${checkedCommit}:refs/heads/${target}`,
      )
      return {
        remote: `${settings.push}/${target}`,
        text: `Pushed to ${settings.push}/${target}.`,
      }
    } catch (error) {
      if (run.runtime.signal.aborted) throw error
      if (!run.pushRetried) return { retry: retry(run, true) }
      return { retry: fail(run, `${settings.push} rejected the push`, failure(error)) }
    }
  }
  const landedReport = async (run: LandRun, settings: Settings, landed: Landed, sha: string) => {
    const pushed = await push(run, settings, sha)
    if (pushed.retry) return pushed.retry
    const intoHostClone = (await realpath(run.entry.source)) === (await realpath(host.ultimateRoot))
    const needsRestart = intoHostClone && restartNeeded(landed.paths)
    let installFailed: string | undefined
    if (intoHostClone && (await installOwed(host.ultimateRoot))) {
      await step(run, 'installing packages into the host clone')
      installFailed = await installOwedPackages(host.ultimateRoot).then(() => undefined, failure)
    }
    const restartsItself = needsRestart && !installFailed && !process.env.ULTIMATE_INSTANCE_OWNER
    return commitLandingOutcome(
      run,
      [
        summary(run.entry.target, landed, sha),
        pushed.text,
        ...(needsRestart ? [restartLine(restartsItself)] : []),
        ...(installFailed ? [`${installHint}\n${installFailed}`] : []),
      ].join('\n'),
      {
        ...landedOutcome(landed),
        ...(pushed.remote ? { pushed: pushed.remote } : {}),
        ...(installFailed ? { hint: installHint, output: installFailed } : {}),
        ...(needsRestart ? { needsRestart } : {}),
        ...(restartsItself ? { restartsItself } : {}),
      },
      sha,
    )
  }
  const mergeIntoIntegration = async (
    run: LandRun,
    path: string,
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
      if (conflicts) await fail(run, reason, conflicts, hint)
      else await fail(run, `merging ${commit.slice(0, 7)} failed`, failure(error))
      return true
    }
  }
  const runCheck = async (
    run: LandRun,
    path: string,
    base: string,
    expectedHead: string,
    check: Check,
    key: string,
    quietWait: Seconds | undefined,
  ) => {
    const memoized = await run.runtime.memo<{ failure?: string }>(key, run.context)
    if (memoized) return memoized
    const checkContext = withAbortSignal(run.runtime.signal, run.context)
    const cleanBefore = host.want(CheckCache)
      ? (await git({ cwd: path, signal: run.runtime.signal }, 'rev-parse', 'HEAD')) ===
          expectedHead &&
        !(await git({ cwd: path, signal: run.runtime.signal }, 'status', '--porcelain'))
      : false
    let cached: CachedCheckPass | undefined
    if (cleanBefore)
      try {
        cached = await host.want(CheckCache)?.lookup(path, check.command, base, checkContext)
      } catch (error) {
        if (run.runtime.signal.aborted) throw error
        host.notice(`Check cache lookup failed for ${check.command}: ${String(error)}`)
      }
    if (cached) {
      const age = formatAgo(cached.at, Date.now(), { ago: true })
      const cachedSummary = cached.summary
        ? `cached (${age}) · ${cached.summary}`
        : `cached (${age})`
      await step(run, `checked: ${check.command}`, {
        result: { command: check.command, result: 'passed', summary: cachedSummary },
        ran: { ms: 0 },
      })
      return run.runtime.memo<{ failure?: string }>(key, {}, run.context)
    }
    if (quietWait)
      await waitForQuietMachine(quietWait, run.runtime.signal, (text) => step(run, text))
    await step(run, `checking: ${check.command}`, { runs: check.command })
    const began = performance.now()
    const ran = await runLanderCheck(
      path,
      check.command,
      checkContext,
      checkPids(host.home),
      checkTemp(host.home),
      limitsFor(check, limits),
      base,
    )
    const ms = performance.now() - began
    const passed = ran.failure === undefined
    if (passed && cleanBefore)
      try {
        await host.want(CheckCache)?.record(
          path,
          check.command,
          {
            ms,
            tail: ran.tail ?? '',
            log: `lander conversation #${run.runtime.conversationId}`,
            run: `lander:${run.id}`,
            expectedHead,
          },
          checkContext,
        )
      } catch (error) {
        if (run.runtime.signal.aborted) throw error
        host.notice(`Check cache record failed for ${check.command}: ${String(error)}`)
      }
    await step(run, `checked: ${check.command}`, {
      result: {
        command: check.command,
        result: passed ? 'passed' : 'failed',
        ...(ran.summary ? { summary: ran.summary } : {}),
      },
      output: ran.failure,
      ran: { ms, timedOut: ran.timedOut },
    })
    return run.runtime.memo<{ failure?: string }>(
      key,
      passed ? {} : { failure: ran.failure },
      run.context,
    )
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
        const { source, target } = entry
        const run: LandRun = { id, attempt, pushRetried, entry, runtime, context }
        try {
          const settings = await landerSettings(host)
          const landingFromEarlierTask = entry.landed
          if (
            landingFromEarlierTask &&
            attempt === 1 &&
            !pushRetried &&
            (await contains(source, landingFromEarlierTask.sha, `refs/heads/${target}`))
          )
            return await landedReport(
              run,
              settings,
              landingFromEarlierTask,
              landingFromEarlierTask.sha,
            )
          let checkedIntegration = await runtime.memo<CheckedIntegration>(
            `prepared:${id}:${attempt}`,
            context,
          )
          if (!checkedIntegration) {
            let mergedBeforeChecks = await runtime.memo<{ base: string; sha: string }>(
              `merged:${id}:${attempt}`,
              context,
            )
            const path = await resetTrackedIntegration(
              source,
              mergedBeforeChecks?.sha ?? (await git(source, 'rev-parse', `refs/heads/${target}`)),
            )
            if (!mergedBeforeChecks) {
              await step(run, 'preparing')
              const base = await git(path, 'rev-parse', 'HEAD')
              if (
                settings.push &&
                (await remote(path, signal, 'ls-remote', settings.push, `refs/heads/${target}`))
              ) {
                await remote(path, signal, 'fetch', '-q', settings.push, target)
                const fetched = await git(path, 'rev-parse', 'FETCH_HEAD')
                if (!(await contains(path, fetched, 'HEAD'))) {
                  await step(run, `merging ${settings.push}/${target}`)
                  if (
                    await mergeIntoIntegration(
                      run,
                      path,
                      fetched,
                      `Merge ${settings.push}/${target}`,
                      `${settings.push}/${target} conflicts with local ${target}`,
                      `Reconcile ${settings.push}/${target} with local ${target}, then submit again.`,
                    )
                  )
                    return
                }
              }
              await step(run, 'merging')
              if (
                await mergeIntoIntegration(
                  run,
                  path,
                  entry.tip,
                  `Merge ${entry.tip.slice(0, 7)} from #${entry.conversationId} into ${target}\n\nUltimate-Conversation: ${entry.conversationId}`,
                  `it conflicts with ${target} in`,
                  `Merge ${target} into your workspace, resolve, verify and submit again.`,
                )
              )
                return
              mergedBeforeChecks = await runtime.memo(
                `merged:${id}:${attempt}`,
                { base, sha: await git(path, 'rev-parse', 'HEAD') },
                context,
              )
            }
            const { base } = mergedBeforeChecks
            await step(run, 'setting up')
            await setup(source, path, await host.projectSettings(), signal)
            for (const [position, group] of settings.checks.entries()) {
              const members = Array.isArray(group) ? group : [group]
              const settledCheckGroup = await Promise.allSettled(
                members.map((check, member) =>
                  runCheck(
                    run,
                    path,
                    base,
                    mergedBeforeChecks.sha,
                    check,
                    `check-result:${id}:${attempt}:${Array.isArray(group) ? `${position}.${member}` : position}`,
                    settings.quietWait,
                  ),
                ),
              )
              const results = settledCheckGroup.map((outcome) => {
                if (outcome.status === 'rejected') throw outcome.reason
                return outcome.value
              })
              const failed = results.findIndex((result) => result.failure !== undefined)
              if (failed !== -1)
                return await fail(
                  run,
                  `check failed: ${members[failed].command}`,
                  results[failed].failure,
                  'Fix it at its cause (a flaky test too: fix or delete it), verify and submit again.',
                )
            }
            const checkedTreeChanged =
              (await git(path, 'rev-parse', 'HEAD')) !== mergedBeforeChecks.sha ||
              (await git(path, 'status', '--porcelain'))
            if (checkedTreeChanged)
              return await fail(
                run,
                'the integration checkout changed during checks',
                `${await git(path, 'log', '--oneline', '-3')}\n${await git(path, 'status', '--short')}`.trim(),
                'Submit again.',
              )
            const rel = relative(await realpath(source), await realpath(host.projectRoot))
            const scoped =
              rel && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
                ? join(path, rel)
                : path
            const refsRoot = existsSync(scoped) ? scoped : path
            const refs = touchedBy(
              staleRefs(refsRoot, await projectFiles(refsRoot)),
              lines(await git(refsRoot, 'diff', '--name-only', '--relative', base, 'HEAD')),
            ).map(formatStaleRef)
            checkedIntegration = await runtime.memo<CheckedIntegration>(
              `prepared:${id}:${attempt}`,
              { base, integrated: mergedBeforeChecks.sha, refs },
              context,
            )
          }
          const { base, integrated, refs } = checkedIntegration
          await step(run, 'fast-forwarding')
          let refused: string | undefined
          const moved = await serializeSourceWrites(source, async () => {
            const current = await git(source, 'rev-parse', `refs/heads/${target}`)
            const replayAfterFastForward = current === integrated
            if (replayAfterFastForward) return false
            if (current !== base) return true
            try {
              const checkoutHoldingTargetBranch = (await listWorktrees(source)).find(
                (tree) => tree.branch === target,
              )?.path
              if (checkoutHoldingTargetBranch)
                await rewriteTree(
                  checkoutHoldingTargetBranch,
                  'merge',
                  '-q',
                  '--ff-only',
                  integrated,
                )
              else await git(source, 'update-ref', `refs/heads/${target}`, integrated, base)
            } catch (error) {
              refused = failure(error)
            }
            return false
          })
          if (refused)
            return fail(
              run,
              `the checkout of ${target} refused the fast-forward to ${integrated.slice(0, 7)}`,
              refused,
            )
          if (moved) {
            if (attempt < maxTargetMoveAttempts) return retry(run)
            return fail(run, `${target} kept moving during ${maxTargetMoveAttempts} attempts.`)
          }
          const weight = await landingWeight(source, base, integrated)
          const firstFastForwardCandidate: Landed = {
            sha: integrated,
            base,
            commits: lines(await git(source, 'log', '--oneline', `${base}..${integrated}`)),
            paths: lines(await git(source, 'diff', '--name-only', base, integrated)),
            ...(refs?.length ? { refs } : {}),
            ...(weight ? { weight } : {}),
          }
          let landed = firstFastForwardCandidate
          await runtime.commit(async (tx) => {
            const draft = await tx.doc(Workspaces, ROOT_CONVERSATION_ID)
            const saved = draft.queue.find((item) => item.id === id)!
            saved.landed ??= firstFastForwardCandidate
            landed = copyJson(saved.landed) as Landed
            draft.items[String(entry.conversationId)].landed = integrated
          }, context)
          return await landedReport(run, settings, landed, integrated)
        } catch (error) {
          if (signal.aborted) throw error
          return fail(run, 'it failed', failure(error))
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
              whenBusy: 'followUp',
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
          const newerSubmissionQueued = index.queue.some((item) => item.conversationId === branch)
          if (newerSubmissionQueued) delete index.items[String(branch)].landedOpen
          else if (await after.working(tx, branch))
            index.items[String(branch)].landedOpen = { submission: id }
          else
            try {
              await after.conclude(tx, branch)
              concludedInThisCommit = true
            } catch (error) {
              host.notice(`Not concluding #${branch} after landing: ${String(error)}`)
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
          starter,
        } = task.state.checkpoint
        const entry = { kind: LanderReportEntry.kind, data: { id, outcome } }
        const content = `${headline}\nDiverged: ${outcome.divergence}\n${conclusionCommitted ? `#${conversationId} is concluded.` : `#${conversationId} still has work under way; it reports when it stops and is concluded once a run ends with nothing under way.`}`
        const owner =
          starter === undefined
            ? undefined
            : await host.harness().commit((tx) => after.ownerIn(tx, starter), context)
        const to = owner === undefined ? undefined : await runtime.conversation(owner, context)
        await runtime.commit(async (tx) => {
          if (to && (await after.ownerIn(tx, to.id)) !== to.id) return undefined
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
