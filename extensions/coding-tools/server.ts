import type { ConversationId, JsonObject } from '@earendil-works/pi-durable'
import { randomUUID } from 'node:crypto'
import { readFile, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import type { Context } from '@earendil-works/chord/context'
import { BACKGROUND_CONTEXT, withCancel } from '@earendil-works/chord/context'
import { bool, num, obj, opt, str } from '@earendil-works/pi-schema'
import {
  defineDoc,
  defineExtension,
  defineTool,
  LiveDoc,
  ROOT_CONVERSATION_ID,
  type ToolExecutionApi,
  type Tx,
  type ToolExecutionResult,
  type ToolPark,
  type ToolRegistration,
  wrapTool,
} from '@earendil-works/pi-durable'
import {
  type BashExecution,
  createBashTool,
  createEditTool,
  createReadTool,
  createWriteTool,
} from '@earendil-works/pi-durable/tools'
import { formatDuration } from '../../lib/format.shared.ts'
import { git, inWorkTree } from '../../lib/git.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { implementAction } from '../../lib/actions.ts'
import { watchSteer } from '../../lib/steer.ts'
import {
  BackgroundEndedEntry,
  BackgroundStarted,
  CancelAction,
  CancelledDoc,
  Committed,
  EditorUrlAction,
  SetEditorUrlAction,
} from './refs.ts'
import { readSettings, updateSettings, userSettingsPath } from '../../lib/settings.ts'
import { Concluded, ConversationsApi } from '../conversations/api.ts'
import { defineEffect } from '../../lib/effect.ts'
import {
  BackgroundGroups,
  CodingTools,
  PendingWork,
  type BashEnvInput,
  type BashEnvProvider,
  type BashEnvValues,
} from './api.ts'
import {
  applyBashEnv,
  dropHostNodeEnv,
  forgetCommand,
  forgetStarted,
  recordStarted,
  startBackground,
  type Started,
  startedByThisProcess,
  stopStarted,
  sweepEarlierProcesses,
  type Swept,
  takeStarted,
} from './background.ts'
import { logTail } from '../../lib/log-tail.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import { ignoring, inProcess, isMissing, settled } from '../../lib/errors.shared.ts'
import { getOrThrow } from '@earendil-works/pi-durable/env'
import { bashRefusal, readRefusal, urlReadRefusal } from './refusals.ts'
import { createsExtension, skillHints, SkillHints } from './skill-hints.ts'

const homesOf = (userHome: string) => [...new Set([userHome, homedir()])]

const fileTurns = new Map<string, Promise<unknown>>()
async function inFileTurn<T>(
  api: ToolExecutionApi,
  path: string,
  context: Context,
  run: () => Promise<T>,
): Promise<T> {
  if (!api.env) return run()
  const key = getOrThrow(await api.env.absolutePath(path.replace(/^@/, ''), context))
  const turn = settled(fileTurns.get(key) ?? Promise.resolve()).then(run)
  fileTurns.set(key, turn)
  try {
    return await turn
  } finally {
    if (fileTurns.get(key) === turn) fileTurns.delete(key)
  }
}

async function refuseSecretStore(
  path: string,
  api: ToolExecutionApi,
  context: Context,
  userHome: string,
) {
  if (!api.env) throw new Error('No execution environment is configured')
  const opened = getOrThrow(await api.env.absolutePath(path.replace(/^@/, ''), context))
  const refused = readRefusal(opened, homesOf(userHome))
  if (refused) throw new Error(refused)
  return opened
}

function refusingSecretReads(
  read: ReturnType<typeof createReadTool>,
  userHome: string,
  recordRead: ReturnType<typeof skillHints>['read'],
) {
  return defineTool({
    ...read,
    async execute(args, api, context) {
      const url = urlReadRefusal(args.path)
      if (url) throw new Error(url)
      const opened = await refuseSecretStore(args.path, api, context, userHome)
      const result = await inFileTurn(api, args.path, context, () =>
        read.execute(args, api, context),
      )
      if (!result.kind && !result.isError) await recordRead(opened, api, context)
      return result
    },
  })
}

function withEditAdvice(
  edit: ReturnType<typeof createEditTool>,
  hints: ReturnType<typeof skillHints>,
  userHome: string,
) {
  return defineTool({
    ...edit,
    async execute(args, api, context) {
      await refuseSecretStore(args.path, api, context, userHome)
      try {
        const result = await inFileTurn(api, args.path, context, () =>
          edit.execute(args, api, context),
        )
        return hints.afterChange(result, args.path, false, api, context)
      } catch (error) {
        if (error instanceof Error && error.message.startsWith('Could not find'))
          throw new Error(
            `${error.message} Read that region of the file again and copy oldText from it before retrying.`,
            { cause: error },
          )
        throw error
      }
    },
  })
}

function defaultBashTimeout() {
  const seconds = Number(process.env.ULTIMATE_BASH_TIMEOUT ?? 600)
  if (!Number.isFinite(seconds) || seconds <= 0)
    throw new Error('ULTIMATE_BASH_TIMEOUT must be a positive finite number of seconds')
  return seconds
}

const backgroundHint =
  'For a server or a long run (a full test suite, a build), pass `background: true` instead: the call returns at once and the exit wakes you.'
const bashTripwireMessage = (seconds: number) =>
  `Tripwire: bash ran past the ${seconds} s default limit and was stopped. ${backgroundHint} Otherwise pass a longer timeout.`

const hookRepoFields = `"$(git symbolic-ref -q --short HEAD)" "$(git rev-parse --show-toplevel)" "$(git rev-parse --path-format=absolute --git-common-dir)"`
const logCommit = `printf 'commit\\t%s\\t%s\\t%s\\t%s\\n' "$(git rev-parse HEAD)" ${hookRepoFields} 2>/dev/null >> "$ULTIMATE_COMMIT_LOG" || true #`
const nonBlockingGitHooks = (conversation: ConversationId) => ({
  'prepare-commit-msg': `git interpret-trailers --in-place --if-exists doNothing --trailer "Ultimate-Conversation: ${conversation}" "$1" #`,
  'post-commit': logCommit,
  'post-applypatch': logCommit,
  'post-merge': `printf 'merge\\t%s\\t%s\\t%s\\t%s\\t%s\\t%s\\n' "$(git rev-parse HEAD)" ${hookRepoFields} "$(git rev-parse -q --verify ORIG_HEAD)" "$(git reflog -1 --format=%gs)" 2>/dev/null >> "$ULTIMATE_COMMIT_LOG" || true #`,
  'post-rewrite': `while read -r old new rest; do printf 'rewrite\\t%s\\t\\t\\t%s\\t%s\\n' "$new" "$(git rev-parse --path-format=absolute --git-common-dir)" "$old"; done 2>/dev/null >> "$ULTIMATE_COMMIT_LOG" || true #`,
})

export async function resolveBashEnv(
  providers: ReadonlyMap<string, BashEnvProvider>,
  input: BashEnvInput,
  signal: AbortSignal | undefined,
  notice: (message: string) => void,
): Promise<BashEnvValues | undefined> {
  if (!providers.size) return undefined
  let merged: BashEnvValues | undefined
  for (const [key, provider] of providers) {
    signal?.throwIfAborted()
    try {
      const values = await provider(input, signal)
      if (!values) continue
      merged ??= {}
      Object.assign(merged, values)
    } catch (error) {
      if (signal?.aborted) throw error
      notice(`coding-tools: bash env provider "${key}" failed: ${String(error)}`)
    }
  }
  return merged
}

export async function prepareBash(
  execution: BashExecution,
  api: Pick<ToolExecutionApi, 'conversationId'>,
  log?: string,
  extraEnv?: BashEnvValues,
) {
  applyBashEnv(execution.env, extraEnv)
  if (!(await inWorkTree(execution.cwd))) return
  execution.env.ULTIMATE_COMMIT_WORKTREE = await git(execution.cwd, 'rev-parse', '--show-toplevel')
  let count = Number(process.env.GIT_CONFIG_COUNT ?? 0)
  for (const [event, command] of Object.entries(nonBlockingGitHooks(api.conversationId))) {
    execution.env[`GIT_CONFIG_KEY_${count}`] = `hook.ultimate-${event}.event`
    execution.env[`GIT_CONFIG_VALUE_${count++}`] = event
    execution.env[`GIT_CONFIG_KEY_${count}`] = `hook.ultimate-${event}.command`
    execution.env[`GIT_CONFIG_VALUE_${count++}`] =
      `[ "$(git rev-parse --show-toplevel 2>/dev/null)" = "$ULTIMATE_COMMIT_WORKTREE" ] || exit 0; ${command}`
  }
  execution.env.GIT_CONFIG_COUNT = String(count)
  if (log) execution.env.ULTIMATE_COMMIT_LOG = log
}

export function changes(command: string) {
  const joinedBashLines = command.replaceAll('\\\n', ' ')
  const end = '(?=$|[\\s;&|)])'
  return (
    new RegExp(`\\bgit\\s+(?:-C\\s+\\S+\\s+|-\\S+\\s+)*(push|commit|merge)${end}`).exec(
      joinedBashLines,
    )?.[1] ??
    new RegExp(`(?:^|[\\s;&|(])(install|migrate)(?=$|[\\s;&|):])`).exec(joinedBashLines)?.[1]
  )
}

const DurableCancellations = defineDoc<{ calls: Record<string, number> }>({
  kind: CancelledDoc.kind,
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ calls: {} }),
})
export const docs = [DurableCancellations, BackgroundGroups, PendingWork, SkillHints]

async function untilStopped(
  run: (context: Context) => Promise<ToolExecutionResult | ToolPark>,
  api: ToolExecutionApi,
  interruptible: boolean | undefined,
  context: Context,
): Promise<ToolExecutionResult | ToolPark> {
  const id = api.conversationId
  const cancellationDoc = await api.snapshot(DurableCancellations, id, context)
  if (!cancellationDoc) await api.commit((tx) => tx.doc(DurableCancellations, id), context)
  const cancelled = (await api.watchDoc(DurableCancellations, id, context))!
  const started = performance.now()
  const { context: command, cancel } = withCancel(context)
  let reason: string | undefined
  let hint = ''
  const stop = (why: string, next = '') => {
    if (reason) return
    reason = why
    hint = next
    cancel(new Error(why))
  }
  const inspectCancelled = (value: typeof cancelled.value) => {
    if (value?.calls[api.callId] !== undefined) stop('Cancelled by the user')
  }
  cancelled.start(async (call) => {
    if (call.kind === 'value') inspectCancelled(call.value)
  })
  const stopSteer = interruptible
    ? await watchSteer(api, context, () =>
        stop(
          'Interrupted by a steering message',
          ' To keep waiting, run it again; for work that must finish whatever arrives, use background: true.',
        ),
      )
    : undefined
  try {
    inspectCancelled(cancelled.value)
    return await run(command)
  } catch (error) {
    if (!reason || context.abortSignal?.aborted) throw error
    const retained = api.retainedOutput()
    const after = formatDuration(performance.now() - started)
    const outputWithTrailingNotice = `${retained.text || '(no output)'}\n[${reason} after ${after}; the command was killed and the output above is the last it printed.${hint}]`
    return {
      output: [
        {
          type: 'text',
          text: outputWithTrailingNotice,
        },
      ],
      structuredOutput: { output: retained.text, truncated: retained.truncated, exitCode: 130 },
    }
  } finally {
    await Promise.all([cancelled.stop(), stopSteer?.()])
  }
}

const editorUrl = (settings: JsonObject) => {
  const editor = settings.editor
  const url = editor && typeof editor === 'object' && !Array.isArray(editor) && editor.openUrl
  return typeof url === 'string' && url ? url : null
}

export const actions = {
  'editor-url': implementAction(EditorUrlAction, async (_args, { host }) =>
    editorUrl(await readSettings(userSettingsPath(host.userHome))),
  ),
  'set-editor-url': implementAction(SetEditorUrlAction, async (args, { host }) => {
    const url = args && typeof args === 'object' && !Array.isArray(args) ? args.url : undefined
    if (typeof url !== 'string') throw new Error('url must be a string, empty to turn links off')
    if (url.trim() && !url.includes('{path}'))
      throw new Error('The URL needs {path}, e.g. zed://file{path}:{line}:{column}')
    let saved: string | null = null
    await updateSettings(userSettingsPath(host.userHome), (settings) => {
      const editor = settings.editor ?? {}
      if (typeof editor !== 'object' || Array.isArray(editor))
        throw new Error('"editor" in ~/.ultimate/settings.json must be an object')
      if (url.trim()) editor.openUrl = url.trim()
      else delete editor.openUrl
      settings.editor = editor
      saved = editorUrl(settings)
    })
    return saved
  }),
  cancel: implementAction(CancelAction, async (args, { host, conversationId }) => {
    const callId =
      args && typeof args === 'object' && !Array.isArray(args) ? args.callId : undefined
    if (typeof callId !== 'string' || conversationId === undefined)
      throw new Error('Invalid bash call')
    const id = conversationId
    await host.harness().commit(async (tx) => {
      const live = await tx.doc(LiveDoc, id)
      const running = new Set(
        [...(live.tools ?? []), ...(live.nestedTools ?? [])].flatMap((slot) =>
          slot.name === 'bash' && slot.status === 'running' ? [slot.callId] : [],
        ),
      )
      if (!running.has(callId)) throw new Error('That bash call is not running')
      const calls = (await tx.doc(DurableCancellations, id)).calls
      for (const ended of Object.keys(calls)) if (!running.has(ended)) delete calls[ended]
      calls[callId] = Date.now()
    }, BACKGROUND_CONTEXT)
    return null
  }),
}

type Made = {
  sha: string
  branch?: string
  toplevel: string
  common: string
  rewrittenFrom?: string
}

async function madeCommits(path: string, conversation: ConversationId) {
  const log = await readFile(path, 'utf8').catch(ignoring(isMissing))
  if (log === undefined) return []
  await rm(path, { force: true })
  const made = new Map<string, Made>()
  const merges = new Map<string, string>()
  const rewrites: string[][] = []
  for (const line of log.split('\n')) {
    const [kind, sha, branch, toplevel, common, extra, reflog] = line.split('\t')
    if (!sha || !common) continue
    if (kind === 'rewrite') rewrites.push([sha, extra])
    else if (kind === 'merge' && reflog?.endsWith(': Fast-forward')) continue
    else if ((kind === 'commit' || kind === 'merge') && !made.has(sha)) {
      made.set(sha, { sha, ...(branch ? { branch } : {}), toplevel, common })
      if (kind === 'merge') merges.set(sha, extra ?? '')
    }
  }
  for (const [sha, old] of rewrites) {
    const commit = made.get(sha)
    if (commit && old) commit.rewrittenFrom = old
  }
  const byRepo = Map.groupBy(made.values(), (commit) => commit.common)
  const events = []
  for (const [sharedGitDir, commits] of byRepo) {
    const shown = await git(
      sharedGitDir,
      'log',
      '--no-walk=unsorted',
      '--format=%H%x00%P%x00%s%x1e',
      ...commits.map((commit) => commit.sha),
    )
    const details = new Map(
      shown
        .split('\x1e')
        .map((record) => record.trim().split('\0'))
        .map(([sha, parents, subject]) => [sha, { parents, subject }]),
    )
    for (const commit of commits) {
      const found = details.get(commit.sha)
      if (!found) continue
      const parents = found.parents ? found.parents.split(' ') : []
      const headBeforeMerge = merges.get(commit.sha)
      const notOwnMergeCommit =
        headBeforeMerge !== undefined && !(parents.length > 1 && parents[0] === headBeforeMerge)
      if (notOwnMergeCommit) continue
      const repo = basename(sharedGitDir) === '.git' ? dirname(sharedGitDir) : sharedGitDir
      events.push({
        conversation,
        sha: commit.sha,
        parents,
        repo,
        ...(commit.toplevel && commit.toplevel !== repo ? { worktree: commit.toplevel } : {}),
        ...(commit.branch ? { branch: commit.branch } : {}),
        subject: found.subject,
        ...(commit.rewrittenFrom ? { rewrittenFrom: commit.rewrittenFrom } : {}),
      })
    }
  }
  return events
}

export default function codingTools(
  host: Pick<
    ExtensionHost,
    | 'emit'
    | 'harness'
    | 'home'
    | 'userHome'
    | 'images'
    | 'need'
    | 'notice'
    | 'onOpen'
    | 'react'
    | 'skills'
  > &
    Partial<Pick<ExtensionHost, 'implement' | 'resource'>>,
) {
  const bashEnvProviders =
    host.resource?.('coding-tools/bash-env', () => new Map<string, BashEnvProvider>()) ??
    new Map<string, BashEnvProvider>()
  host.implement?.(CodingTools, {
    registerBashEnv(key, provider) {
      bashEnvProviders.set(key, provider)
      return () => {
        if (bashEnvProviders.get(key) === provider) bashEnvProviders.delete(key)
      }
    },
  })
  const hints = skillHints(host.skills)
  const write = createWriteTool()
  const advisedWrite = defineTool({
    ...write,
    async execute(args, api, context) {
      await refuseSecretStore(args.path, api, context, host.userHome)
      const newExtension = await createsExtension(args.path, api, context)
      const result = await inFileTurn(api, args.path, context, () =>
        write.execute(args, api, context),
      )
      return hints.afterChange(result, args.path, newExtension, api, context)
    },
  })
  const concludedWithOwners = async (tx: Tx, conversation: ConversationId) => {
    const ended = await host.need(ConversationsApi).concludedIn(tx)
    for (let id: ConversationId | undefined = conversation; id !== undefined;) {
      if (ended.has(id)) return true
      id = (await tx.conversation(id))?.owner?.conversationId
    }
    return false
  }
  const reportEnded = async (
    conversation: ConversationId,
    { name, command, pgid, log }: { name: string; command: string; pgid: number; log: string },
    { exitCode, signal }: { exitCode: number | null; signal: string | null },
  ) => {
    const tail = await logTail(log)
    const how = signal ? `was ended by ${signal}` : `exited with code ${exitCode}`
    const content = `Background process group ${pgid} ${how}: ${command}\nLog: ${log}\n${tail ? `Last lines:\n${tail}` : '(no output)'}`
    const harness = host.harness()
    const handle = await harness.conversation(conversation, BACKGROUND_CONTEXT)
    if (!handle) return
    await harness.commit(async (tx) => {
      if (!(await concludedWithOwners(tx, conversation)))
        await handle.admit(tx, {
          type: 'input',
          requestId: `background-ended:${name}`,
          whenBusy: 'steer',
          entry: {
            kind: BackgroundEndedEntry.kind,
            data: { command, pgid, exitCode, signal, log, tail },
          },
          content,
        })
      await forgetStarted(tx, (other) => other !== name)
    }, BACKGROUND_CONTEXT)
    await forgetCommand(host.home, { conversation, name })
  }
  const reportRestart = async ({ conversation, name, pgid, command, log }: Swept) => {
    const tail = await logTail(log)
    const harness = host.harness()
    const handle = await harness.conversation(conversation, BACKGROUND_CONTEXT)
    if (!handle) return
    const group = pgid === null ? 'Background process group' : `Background process group ${pgid}`
    await harness.commit(async (tx) => {
      if (await concludedWithOwners(tx, conversation)) return
      await handle.admit(tx, {
        type: 'input',
        requestId: `background-ended:${name}`,
        whenBusy: 'steer',
        entry: {
          kind: BackgroundEndedEntry.kind,
          data: { command, pgid: pgid ?? 0, exitCode: null, signal: 'restart', log, tail },
        },
        content: `${group} was stopped when Ultimate restarted: ${command}. Log: ${log}. Rerun it if you still need it.`,
      })
    }, BACKGROUND_CONTEXT)
  }
  host.onOpen(() =>
    sweepEarlierProcesses(host.home, startedByThisProcess, reportRestart)
      .then(() =>
        host.harness().commit((tx) => forgetStarted(tx, startedByThisProcess), BACKGROUND_CONTEXT),
      )
      .catch((error: unknown) =>
        host.notice(`Stopping background processes an earlier Ultimate left: ${String(error)}`),
      ),
  )
  const StopBackground = defineEffect<{ groups: Started[] }, null>(
    'coding-tools.stop-background',
    async ({ groups }) => {
      await stopStarted(host.home, groups)
      return null
    },
    async (_tx, { groups }, outcome) => {
      if (!outcome.ok)
        host.notice(
          `Stopping background processes of #${[...new Set(groups.map((group) => group.conversation))].join(', #')} failed: ${outcome.error}`,
        )
    },
  )
  host.react('stop-background', [Concluded], async (tx, event) => {
    if (!Concluded.is(event)) return
    const groups = await takeStarted(tx, event.data.conversations)
    if (!groups.length) return
    await tx.createTask(
      StopBackground,
      { groups },
      {
        conversationId: ROOT_CONVERSATION_ID,
        ownership: { kind: 'conversation' },
        background: true,
      },
    )
  })
  const shell = createBashTool()
  const parameters = obj({
    command: str({ description: 'Bash command to execute' }),
    timeout: opt(
      num({
        description:
          'Timeout in seconds (optional; without it a default tripwire, 600 s unless configured, stops the command)',
      }),
    ),
    interruptible: opt(
      bool({
        description:
          'Only for commands that just wait or poll (CI checks, deploys, a file appearing): a steering message kills the command and returns its output so far. Never for a script or anything that must finish (it changes things, or costs a long rerun): run that with background: true instead.',
      }),
    ),
    background: opt(
      bool({
        description:
          'For servers and other long-running processes: start the command in its own process group and return at once with the group id, a log file of its output and the command that stops it. Do not add & yourself. When it ends, its exit code and the last lines of its log arrive as a new input that wakes you: do not poll or sleep on the log to wait for it. Ultimate stops it when this conversation concludes or Ultimate restarts.',
      }),
    ),
  })
  const tracedBashTool = defineTool({
    ...shell,
    parameters,
    async execute({ interruptible, background, ...args }, api, context) {
      const refused = bashRefusal(
        args.command,
        { interruptible, background },
        homesOf(host.userHome),
      )
      if (refused) throw new Error(refused)
      if (background) {
        if (!api.env) throw new Error('No execution environment is configured')
        const extraEnv = await resolveBashEnv(
          bashEnvProviders,
          {
            conversationId: api.conversationId,
            command: args.command,
            cwd: api.env.cwd,
            background: true,
          },
          context.abortSignal,
          host.notice,
        )
        const { pgid, log, started, stop, exited } = await startBackground(
          host,
          api.conversationId,
          api.env.cwd,
          args.command,
          context.abortSignal,
          extraEnv,
        )
        const concluded = await api
          .commit(async (tx) => {
            if (await concludedWithOwners(tx, api.conversationId)) return true
            await recordStarted(tx, started)
            await host.emit(tx, BackgroundStarted, started)
            return false
          }, context)
          .catch(async (error: unknown) => {
            await stop()
            throw error
          })
        if (concluded) {
          await stop()
          throw new Error('This conversation is concluded; its background processes are stopped')
        }
        inProcess(
          'a restart stops the group itself, so no exit outlives the process to report',
          exited
            .then((outcome) =>
              reportEnded(
                api.conversationId,
                { name: started.name, command: args.command, pgid, log },
                outcome,
              ),
            )
            .catch((error: unknown) =>
              host.notice(`Reporting the end of background group ${pgid}: ${String(error)}`),
            ),
        )
        const output = `Started in the background as process group ${pgid}.\nOutput: ${log}\nStop it with: kill -- -${pgid}\nDo not poll it: end your turn, its exit wakes you.`
        return {
          output: [{ type: 'text', text: output }],
          structuredOutput: { output, truncated: false, exitCode: 0 },
        }
      }
      const change = interruptible ? changes(args.command) : undefined
      if (change)
        throw new Error(
          `An interruptible command must only wait, but this one changes things (${change}). Run the change in its own bash call, then wait in a separate interruptible one.`,
        )
      const invocationLog = join(tmpdir(), `ultimate-commits-${randomUUID()}.log`)
      const run = async (command: Context) => {
        const call = createBashTool({
          commandPrefix: dropHostNodeEnv,
          prepare: async (execution) => {
            const extraEnv = await resolveBashEnv(
              bashEnvProviders,
              {
                conversationId: api.conversationId,
                command: execution.command,
                cwd: execution.cwd,
                background: false,
              },
              command.abortSignal,
              host.notice,
            )
            await prepareBash(execution, api, invocationLog, extraEnv)
          },
        })
        const result = await call.execute(args, api, command)
        if (!result.kind && !result.isError) await hints.bash(args.command, api, command)
        return result
      }
      try {
        return await untilStopped(run, api, interruptible, context)
      } finally {
        const advisoryCommits = await madeCommits(invocationLog, api.conversationId)
        if (advisoryCommits.length)
          await api
            .commit(async (tx) => {
              for (const commit of advisoryCommits) await host.emit(tx, Committed, commit)
            }, context)
            .catch((error: unknown) =>
              console.error('coding-tools: recording commits failed:', error),
            )
      }
    },
  })
  return defineExtension({
    name: 'coding-tools',
    tasks: [StopBackground],
    tools: [
      refusingSecretReads(createReadTool({ images: host.images }), host.userHome, hints.read),
      { ...advisedWrite, callers: ['model'] },
      { ...withEditAdvice(createEditTool(), hints, host.userHome), callers: ['model'] },
      tracedBashTool,
    ] as ToolRegistration[],
    wraps: [
      wrapTool(createBashTool(), (bash) => ({
        ...bash,
        async execute(args, api, context) {
          const explicit = args.timeout !== undefined
          const timeout = args.timeout ?? defaultBashTimeout()
          try {
            return await bash.execute({ ...args, timeout }, api, context)
          } catch (error) {
            if (
              error instanceof Error &&
              /^Command timed out after [\d.e+-]+ seconds$/.test(error.message)
            )
              throw new Error(
                explicit ? `${error.message}. ${backgroundHint}` : bashTripwireMessage(timeout),
                { cause: error },
              )
            throw error
          }
        },
      })),
    ],
  })
}
