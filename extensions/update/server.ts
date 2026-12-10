import { existsSync } from 'node:fs'
import { readFile, realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import type { JsonValue } from '@earendil-works/chord/json'
import { defineExtension, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import type { EventToken } from '../../shared/events.ts'
import { implementAction } from '../../lib/actions.ts'
import { ignoring, isMissing, meansNone, settled } from '../../lib/errors.shared.ts'
import { deadline, every, pace } from '../../lib/timers.shared.ts'
import { compareUrl } from '../../lib/compare.shared.ts'
import { exec } from '../../lib/exec.ts'
import {
  cloneWideUpdateLock,
  installedSince,
  installOwed,
  installPackages,
} from '../../lib/packages.ts'
import { fastForward, Refusal } from '../../lib/fast-forward.ts'
import type { Git, Standing } from '../../lib/fast-forward.ts'
import { githubRepo } from '../../lib/project-identity.ts'
import { readSettings, updateSettings, userSettingsPath } from '../../lib/settings.ts'
import { ConversationsApi } from '../conversations/api.ts'
import { SubagentsApi } from '../subagents/api.ts'
import { WorkspacesApi } from '../workspaces/api.ts'
import { PauseApi } from '../pause/api.ts'
import {
  cloneState,
  fetchIfDue,
  gitPath,
  layersOf,
  MIGRATION_GUIDE_CAP,
  migrationsInRange,
  readMigrationGuides,
  readVersion,
  resolveChannelTarget,
  SUMMARY_SYSTEM,
  summaryFor,
  updateMessages,
  versionAtRef,
  withLock,
} from './clone.ts'
import {
  Applied,
  CheckAction,
  MergeAction,
  Refused,
  SetChannelAction,
  StateAction,
  UpdateAction,
  UpgradeAction,
} from './refs.ts'
import type { Channel, MigrationInfo, UpdateResult, UpdateState } from './refs.ts'
import { UpdateApi } from './api.ts'
import { AutomationsApi } from '../automations/api.ts'

export const TICK = 5 * 60_000
export const DEFAULT_CHANNEL: Channel = 'stable'

export const gitIn =
  (root: string): Git =>
  async (...args) => {
    try {
      const nonInteractiveGitEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0' }
      return (
        await exec('git', args, { cwd: root, env: nonInteractiveGitEnv, timeout: 120_000 })
      ).stdout.trim()
    } catch (error) {
      const { code, stderr = '' } = error as { code?: string | number; stderr?: string }
      throw Object.assign(
        new Error(`git ${args[0]} failed: ${stderr.trim() || String(error)}`, { cause: error }),
        { code },
      )
    }
  }

const read = (path: string) => readFile(path, 'utf8').catch(ignoring(isMissing))
const swapAlreadyRunning = (error: string) => error.startsWith('A core swap is already in progress')
const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

export const AUTO_RESTART_PAUSE = 10 * 60_000

export function restartOnStaleLoad(options: {
  stale: () => Promise<boolean>
  restart: () => Promise<string>
  notice: (message: string) => void
  last: { read: () => Promise<number | undefined>; write: (at: number) => Promise<void> }
  pending: { current?: Promise<void> }
  now?: () => number
}) {
  const { stale, restart, notice, last, pending, now = Date.now } = options
  return () => {
    pending.current ??= (async () => {
      const at = await last.read()
      const restartCooldownActive = at !== undefined && now() - at < AUTO_RESTART_PAUSE
      if (restartCooldownActive) return
      if (!(await stale())) return
      await last.write(now())
      const error = await restart()
      if (!swapAlreadyRunning(error)) notice(`Automatic restart failed: ${error}`)
    })()
      .catch((error: unknown) => notice(`Automatic restart: ${String(error)}`))
      .finally(() => {
        pending.current = undefined
      })
  }
}

async function installOnce(
  host: ExtensionHost,
): Promise<{ install: 'done' | 'failed' | 'skipped'; installError?: string }> {
  const shared = reloadSharedState(host)
  const root = host.ultimateRoot
  if (!shared.failed && !(await installOwed(root))) return { install: 'skipped' }
  const lockfile = await read(join(root, 'pnpm-lock.yaml'))
  try {
    await installPackages(root)
  } catch (error) {
    const installError = tail(error)
    shared.failed = { lockfile, error: installError }
    return { install: 'failed', installError }
  }
  shared.failed = undefined
  const broken = host.extensions().some((extension) => extension.server?.error)
  const scheduleRecoveryAfterInstall = shared.recover
  if (broken) scheduleRecoveryAfterInstall?.()
  return { install: 'done' }
}

const checkoutWriteWaitMs = 60_000
const cloneInstallWaitMs = 10 * 60_000

export function loadable(host: ExtensionHost): Promise<void> {
  const shared = reloadSharedState(host)
  const root = host.ultimateRoot
  shared.installing ??= (async () => {
    const checkoutWriteLock = await gitPath(gitIn(root), root, 'index.lock').catch(meansNone)
    const checkoutWriteDeadlineMs = Date.now() + checkoutWriteWaitMs
    if (checkoutWriteLock)
      while (existsSync(checkoutWriteLock) && Date.now() < checkoutWriteDeadlineMs) await pace(50)
    const failure = (error: string) =>
      new Error(`pnpm install failed, so the packages on disk are not the lockfile's:\n${error}`)
    const failedInstall = shared.failed
    const sameLockfileAlreadyFailed =
      failedInstall && failedInstall.lockfile === (await read(join(root, 'pnpm-lock.yaml')))
    if (sameLockfileAlreadyFailed) throw failure(failedInstall.error)
    if (!failedInstall && !(await installOwed(root))) return
    const result = await withLock(
      await cloneWideUpdateLock(root),
      () => installOnce(host),
      cloneInstallWaitMs,
    )
    await refresh(host, false).catch((error: unknown) =>
      host.notice(`Update check: ${String(error)}`),
    )
    if (!result) throw new Error('Another Ultimate is still installing packages into this clone')
    if (result.install === 'failed') throw failure(result.installError!)
  })().finally(() => {
    shared.installing = undefined
  })
  return shared.installing
}

function tail(error: unknown) {
  const { stdout = '', stderr = '' } = error as { stdout?: string; stderr?: string }
  const output = `${stdout}${stderr}`.trim()
  return output ? output.split('\n').slice(-20).join('\n') : String(error)
}

const sharesHostCloneAsPreview = () => Boolean(process.env.ULTIMATE_INSTANCE_OWNER)

const previewState = (root: string, channel: Channel = DEFAULT_CHANNEL): UpdateState => ({
  root,
  channel,
  behind: 0,
  commits: [],
  install: false,
  restart: false,
  preview: true,
})

export default function update(host: ExtensionHost) {
  host.need(WorkspacesApi)
  host.need(ConversationsApi)
  host.need(SubagentsApi)
  host.want(PauseApi)
  host.implement(UpdateApi, { state: () => locallyRefreshedState(host) })
  const automations = host.need(AutomationsApi)
  host.onOpen(async (opened) => {
    opened.defer(
      automations.trigger({ event: Applied, description: 'An update was applied', fields: {} }),
    )
    opened.defer(
      automations.trigger({ event: Refused, description: 'An update was refused', fields: {} }),
    )
  })
  host.react('automations', [Applied, Refused], (tx, event) => automations.matched(tx, event), {
    from: { cursorOf: 'automations/events' },
  })
  const shared = reloadSharedState(host)
  if (sharesHostCloneAsPreview()) return defineExtension({ name: 'update' })
  const lastFile = join(host.home, 'update-auto-restart.json')
  const pending = host.resource<{ current?: Promise<void> }>('update.auto-restart', () => ({}))
  const stale = async () =>
    host.coreChanged() ||
    (await installedSince(host.ultimateRoot, Date.parse(host.system().process.startedAt)))
  const onLoadError = restartOnStaleLoad({
    stale,
    restart: () => host.restart(async () => {}),
    notice: (message) => host.notice(message),
    last: {
      read: () =>
        readFile(lastFile, 'utf8').then(
          (text) => (JSON.parse(text) as { at: number }).at,
          () => undefined,
        ),
      write: (at) => writeFile(lastFile, JSON.stringify({ at })),
    },
    pending,
  })
  host.onLoadError(onLoadError)
  shared.recover = onLoadError
  host.onBeforeLoad(() => loadable(host))
  const tick = () => {
    if (host.want(PauseApi)?.paused()) return
    shared.ticking ??= refresh(host, true)
      .catch((error: unknown) => host.notice(`Update check: ${String(error)}`))
      .finally(() => {
        shared.ticking = undefined
      })
  }
  const cancelStart = deadline(30_000, tick)
  const stopTicking = every(TICK, tick)
  host.onClose(async () => {
    cancelStart()
    stopTicking()
    await shared.ticking
    if (shared.installing) await settled(shared.installing)
  })
  return defineExtension({ name: 'update' })
}

type Shared = {
  ticking: Promise<void> | undefined
  checking: Promise<void> | undefined
  updating: Promise<UpdateResult> | undefined
  installing: Promise<void> | undefined
  failed: { lockfile: string | undefined; error: string } | undefined
  recover: (() => void) | undefined
  latest: UpdateState | undefined
  latestSeq: number
  refreshSeq: number
  updated: (UpdateResult & { ok: true }) | undefined
  settingsWarning: string | undefined
}

const reloadSharedState = (host: ExtensionHost) =>
  host.resource<Shared>('update.state', () => ({
    ticking: undefined,
    checking: undefined,
    updating: undefined,
    installing: undefined,
    failed: undefined,
    recover: undefined,
    latest: undefined,
    latestSeq: 0,
    refreshSeq: 0,
    updated: undefined,
    settingsWarning: undefined,
  }))

async function readChannel(host: ExtensionHost): Promise<Channel> {
  if (!host.userHome) return DEFAULT_CHANNEL
  const shared = reloadSharedState(host)
  const path = userSettingsPath(host.userHome)
  const warn = (detail: string) => {
    const message = `Update settings (${path}): ${detail}`
    if (shared.settingsWarning === message) return DEFAULT_CHANNEL
    shared.settingsWarning = message
    host.notice(message)
    return DEFAULT_CHANNEL
  }
  let settings: Record<string, unknown>
  try {
    settings = await readSettings(path)
  } catch (error) {
    return warn(String(error))
  }
  const section = settings.update
  if (section !== undefined && !isPlainObject(section)) return warn('update must be an object')
  const channel = section?.channel
  if (channel === undefined || channel === 'stable' || channel === 'nightly') {
    shared.settingsWarning = undefined
    return channel ?? DEFAULT_CHANNEL
  }
  return warn('update.channel must be "stable" or "nightly"')
}

async function ask(host: ExtensionHost, input: string) {
  const conversations = host.need(ConversationsApi)
  const model = await conversations.summaryModel()
  if (!model) return undefined
  const response = await conversations.askSummaryModel(
    host.modelRuntime,
    SUMMARY_SYSTEM,
    input,
    AbortSignal.timeout(60_000),
    { model },
  )
  return response.stopReason === 'stop' ? response.text : undefined
}

async function refresh(host: ExtensionHost, fetchAndSummarizeUnderLock: boolean, force = false) {
  const shared = reloadSharedState(host)
  const root = host.ultimateRoot
  const git = gitIn(root)
  const [channel, devCheckout, summaryFile] = await Promise.all([
    readChannel(host),
    isSelfHostedClone(host),
    gitPath(git, root, 'ultimate-update-summary.json'),
  ])
  const cloneOptions = { channel, devCheckout }
  const checked = fetchAndSummarizeUnderLock
    ? await withLock(await cloneWideUpdateLock(root), async () => {
        const error = await fetchIfDue(git, root, Date.now(), force)
        const { head, remoteHead } = await cloneState(git, root, cloneOptions)
        if (remoteHead)
          await summaryFor(
            summaryFile,
            `${head}..${remoteHead}`,
            () => updateMessages(git, `${head}..${remoteHead}`),
            (input) => ask(host, input),
          )
        return { error, seq: ++shared.refreshSeq }
      })
    : undefined
  const seq = checked ? checked.seq : ++shared.refreshSeq
  const error = checked ? checked.error : shared.latest?.error
  const clone = await cloneState(git, root, cloneOptions)
  const repo = clone.remoteHead ? await githubRepo(root) : undefined
  const startedAt = Date.parse(host.system().process.startedAt)
  const { head, remoteHead, diverged, ...rest } = clone
  const summary = remoteHead
    ? await summaryFor(summaryFile, `${head}..${remoteHead}`, () =>
        updateMessages(git, `${head}..${remoteHead}`),
      )
    : undefined
  const landingNow = rest.behind ? await landingRefusalOrClosedStorage(host) : undefined
  const next: UpdateState = {
    root,
    head,
    ...rest,
    ...(summary ? { summary } : {}),
    refused: rest.refused ?? landingNow,
    ...(diverged && !landingNow && devCheckout ? { merge: true as const } : {}),
    ...(error ? { error } : {}),
    ...(repo && remoteHead ? { compare: compareUrl(repo, head, remoteHead) } : {}),
    install: !!shared.failed || (await installOwed(root)),
    restart: host.coreChanged() || (await installedSince(root, startedAt)),
    ...(shared.updated ? { updated: shared.updated } : {}),
  }
  if (!next.refused) delete next.refused
  if (seq < shared.latestSeq) return
  shared.latestSeq = seq
  shared.latest = next
}

async function locallyRefreshedState(host: ExtensionHost) {
  const shared = reloadSharedState(host)
  if (sharesHostCloneAsPreview()) return previewState(host.ultimateRoot)
  if (!shared.latest || shared.latest.channel !== (await readChannel(host)))
    await refresh(host, false)
  return shared.latest!
}

const isSelfHostedClone = async (host: ExtensionHost) =>
  (await realpath(host.ultimateRoot)) === (await realpath(host.projectRoot))

const migrationReason = (migration: MigrationInfo, from?: string, to?: string) =>
  [
    ...(migration.majorBump
      ? [from && to ? `major version jump (${from} → ${to})` : 'major version jump']
      : []),
    ...(migration.files.length ? [migration.files.join(', ')] : []),
  ].join(' and ')

const mergeInput = (branch: string, root: string, ahead: number, behind: number) =>
  [
    `Update with @ultimate: ${branch} in ${root} has diverged from origin/${branch} (${ahead} local ${ahead === 1 ? 'commit' : 'commits'}, ${behind} new upstream), so Update now can't fast-forward it.`,
    `Start a coordinator branch that merges origin/${branch} into ${branch} in its worktree: git fetch origin, then a normal git merge origin/${branch}, never a rebase, reset or force push.`,
    'It resolves the conflicts it can resolve safely, sends the unclear ones back as decisions, runs the checks and the tests covering the conflicts, and lands the merge with workspace submit.',
    'Afterwards the update item asks for any restart the upstream changes need.',
  ].join('\n')

function upgradeInput(
  root: string,
  clone: Awaited<ReturnType<typeof cloneState>> & { remoteHead: string; migration: MigrationInfo },
  guides: { path: string; body: string }[],
  truncated: boolean,
) {
  const targetLabel = clone.targetTag ?? `origin/${clone.branch ?? 'main'}`
  const versionJump =
    clone.version && clone.targetVersion && clone.version !== clone.targetVersion
      ? ` (${clone.version} → ${clone.targetVersion})`
      : ''
  const lines = [
    `Upgrade with @ultimate: ${root}${versionJump} — ${clone.behind} ${clone.behind === 1 ? 'commit' : 'commits'} to ${targetLabel} (${clone.head.slice(0, 7)}..${clone.remoteHead.slice(0, 7)}, ${clone.devCheckout ? 'dev checkout' : `${clone.channel} channel`}).`,
    `Update paused before touching disk because this range includes ${migrationReason(clone.migration, clone.version, clone.targetVersion)}.`,
    ...(clone.diverged && clone.branch
      ? [
          `Note: ${clone.branch} also has ${clone.ahead} local ${clone.ahead === 1 ? 'commit' : 'commits'} diverged from ${targetLabel}; merge on a coordinator branch (git merge, never rebase/reset/force-push) after preparing.`,
        ]
      : []),
    '1. Review the incoming migration guide(s) below (read pre-switch via git show) and inspect this project and ~/.ultimate/settings.json as needed.',
    '2. Explain what will change, take backups, do pre-switch prep, and ask the user before switching code.',
    clone.diverged
      ? '3. Once prepared, merge the incoming commits on a coordinator branch and land with workspace submit.'
      : "3. Once confirmed, apply with codemode: `tools.action({ extension: 'update', action: 'update', args: { allowMigration: true } })`.",
    '4. If server/shared or packages changed, call `restart` — your run resumes in the new version with this context for any post-restart steps.',
    ...guides.flatMap((guide) => ['', `--- ${guide.path} ---`, guide.body.trimEnd()]),
    ...(truncated
      ? [
          '',
          `[Guide output truncated at ${MIGRATION_GUIDE_CAP} characters; read in full pre-switch with \`git -C ${root} show ${clone.remoteHead}:<path>\`.]`,
        ]
      : []),
  ]
  return lines.join('\n')
}

async function submitToUltimate(host: ExtensionHost, content: string, requestId: string) {
  const id = await host.need(SubagentsApi).standing('ultimate', context)
  const conversation = (await host.harness().conversation(id, context))!
  await conversation.submit({ type: 'input', content, requestId, whenBusy: 'followUp' }, context)
  return { id }
}

async function landingRefusalOrClosedStorage(host: ExtensionHost) {
  let index
  try {
    index = await host
      .harness()
      .snapshot(host.need(WorkspacesApi).doc, ROOT_CONVERSATION_ID, context)
  } catch {
    return undefined
  }
  const root = await realpath(host.ultimateRoot)
  return index?.queue.some((entry) => entry.source === root && entry.state === 'landing')
    ? 'The lander is landing into this clone'
    : undefined
}

async function recordWithoutRollingBackClone<D extends JsonValue>(
  host: ExtensionHost,
  event: EventToken<D>,
  data: D,
) {
  try {
    await host.harness().commit((tx) => host.emit(tx, event, data), context)
  } catch (error) {
    host.notice(`Update event: ${String(error)}`)
  }
}

async function run(host: ExtensionHost, allowMigration: boolean): Promise<UpdateResult> {
  const root = host.ultimateRoot
  const refuse = async (refused: string): Promise<UpdateResult> => {
    await recordWithoutRollingBackClone(host, Refused, { root, reason: refused })
    return { ok: false, refused }
  }
  const result = await withLock(await cloneWideUpdateLock(root), () =>
    apply(host, refuse, allowMigration),
  )
  return result ?? refuse('Another Ultimate is updating this clone')
}

async function apply(
  host: ExtensionHost,
  refuse: (refused: string) => Promise<UpdateResult>,
  allowMigration = false,
): Promise<UpdateResult> {
  const root = host.ultimateRoot
  const git = gitIn(root)
  const [channel, devCheckout] = await Promise.all([readChannel(host), isSelfHostedClone(host)])
  let moved
  try {
    const resolveTarget = async (runGit: Git, originDefault: string) => {
      const target = await resolveChannelTarget(runGit, originDefault, channel, devCheckout)
      if (target.kind === 'no-releases')
        throw new Refusal(
          `No stable release (vX.Y.Z) on origin yet; switch channel to nightly to pull ${originDefault}`,
        )
      if (target.kind === 'waiting-for-release')
        throw new Refusal(
          `HEAD is ahead of the latest stable release (${target.latestTag}); waiting for the next release tag (switch channel to nightly to pull ${originDefault})`,
        )
      return { ref: target.ref, label: target.label }
    }
    const admitAfterFetchBeforeMerge = async (state: Standing) => {
      const landing = await landingRefusalOrClosedStorage(host)
      if (landing || allowMigration) return landing
      const [from, to] = await Promise.all([readVersion(root), versionAtRef(git, state.remote)])
      const migration = await migrationsInRange(git, state.remote, from, to)
      return migration
        ? `This update includes a migration (${migrationReason(migration, from, to)}) — use Upgrade with @ultimate, or call update with { allowMigration: true } once prepared`
        : undefined
    }
    moved = await fastForward(git, undefined, admitAfterFetchBeforeMerge, resolveTarget)
  } catch (error) {
    if (error instanceof Refusal) return refuse(error.message)
    throw error
  }
  const files =
    moved.before === moved.after ? '' : await git('diff', '--name-only', moved.before, moved.after)
  const layers = layersOf(files.split('\n').filter(Boolean))
  const { install, installError } = await installOnce(host)
  const result = {
    ok: true as const,
    from: moved.before.slice(0, 7),
    to: moved.after.slice(0, 7),
    commits: moved.behind,
    layers,
    install,
    ...(installError ? { installError } : {}),
  }
  if (moved.behind || install !== 'skipped') reloadSharedState(host).updated = result
  if (moved.behind) {
    await recordWithoutRollingBackClone(host, Applied, {
      root,
      from: moved.before,
      to: moved.after,
      commits: moved.behind,
      layers,
      install,
    })
  }
  return result
}

export const actions = {
  state: implementAction(StateAction, (_args, { host }) => locallyRefreshedState(host)),
  check: implementAction(CheckAction, async (_args, { host }) => {
    const shared = reloadSharedState(host)
    if (sharesHostCloneAsPreview()) return previewState(host.ultimateRoot)
    const backgroundCheckBeforeForcedFetch = shared.ticking
    await backgroundCheckBeforeForcedFetch
    shared.checking ??= refresh(host, true, true).finally(() => {
      shared.checking = undefined
    })
    await shared.checking
    return shared.latest!
  }),
  'set-channel': implementAction(SetChannelAction, async (args, { host }) => {
    const channel = isPlainObject(args) ? args.channel : undefined
    if (channel !== 'stable' && channel !== 'nightly')
      throw new Error('channel must be "stable" or "nightly"')
    if (sharesHostCloneAsPreview()) return previewState(host.ultimateRoot, channel)
    await updateSettings(userSettingsPath(host.userHome), (settings) => {
      settings.update = { ...(isPlainObject(settings.update) ? settings.update : {}), channel }
    })
    await refresh(host, false)
    return reloadSharedState(host).latest!
  }),
  update: implementAction(UpdateAction, async (args, { host }): Promise<UpdateResult> => {
    const shared = reloadSharedState(host)
    if (sharesHostCloneAsPreview())
      return { ok: false, refused: 'A preview never updates the clone it runs from' }
    if (args !== null && args !== undefined) {
      if (
        !isPlainObject(args) ||
        (args.allowMigration !== undefined && typeof args.allowMigration !== 'boolean')
      )
        throw new Error('allowMigration must be a boolean')
    }
    const allowMigration = isPlainObject(args) && args.allowMigration === true
    shared.updating ??= run(host, allowMigration).finally(() => {
      shared.updating = undefined
    })
    const result = await shared.updating
    await refresh(host, false)
    return result
  }),
  merge: implementAction(MergeAction, async (_args, { host }) => {
    if (sharesHostCloneAsPreview())
      throw new Error('A preview never updates the clone it runs from')
    await refresh(host, false)
    const latest = reloadSharedState(host).latest!
    if (!latest.merge) throw new Error(latest.refused ?? `${latest.branch} has not diverged`)
    const [channel, devCheckout] = await Promise.all([readChannel(host), isSelfHostedClone(host)])
    const { head, remoteHead } = await cloneState(gitIn(host.ultimateRoot), host.ultimateRoot, {
      channel,
      devCheckout,
    })
    return submitToUltimate(
      host,
      mergeInput(latest.branch!, latest.root, latest.ahead ?? 0, latest.behind),
      `update-merge:${head}..${remoteHead}`,
    )
  }),
  upgrade: implementAction(UpgradeAction, async (_args, { host }) => {
    if (sharesHostCloneAsPreview())
      throw new Error('A preview never updates the clone it runs from')
    await refresh(host, false)
    const latest = reloadSharedState(host).latest!
    if (!latest.migration) throw new Error('No pending migration in the incoming update')
    if (latest.refused && !latest.merge) throw new Error(latest.refused)
    const root = host.ultimateRoot
    const git = gitIn(root)
    const [channel, devCheckout] = await Promise.all([readChannel(host), isSelfHostedClone(host)])
    const clone = await cloneState(git, root, { channel, devCheckout })
    if (!clone.remoteHead || !clone.migration)
      throw new Error('No pending migration in the incoming update')
    const { guides, truncated } = await readMigrationGuides(
      git,
      clone.remoteHead,
      clone.migration.files,
    )
    return submitToUltimate(
      host,
      upgradeInput(
        root,
        { ...clone, remoteHead: clone.remoteHead, migration: clone.migration },
        guides,
        truncated,
      ),
      `update-upgrade:${clone.head}..${clone.remoteHead}`,
    )
  }),
}
