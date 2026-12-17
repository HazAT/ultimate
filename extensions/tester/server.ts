import { createHash, randomUUID } from 'node:crypto'
import { createWriteStream, existsSync } from 'node:fs'
import { mkdir, realpath, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { BACKGROUND_CONTEXT, withCancel } from '@earendil-works/chord/context'
import { bool, obj, opt, str } from '@earendil-works/pi-schema'
import {
  defineDoc,
  defineExtension,
  defineTask,
  defineTool,
  ROOT_CONVERSATION_ID,
  wrapTool,
} from '@earendil-works/pi-durable'
import { errnoCode, ignoring, isMissing } from '../../lib/errors.shared.ts'
import type { ConversationId, TaskId, Tx } from '@earendil-works/pi-durable'
import { createBashTool } from '@earendil-works/pi-durable/tools'
import { implementAction } from '../../lib/actions.ts'
import { exec } from '../../lib/exec.ts'
import { formatAgo, formatDuration } from '../../lib/format.shared.ts'
import { contains, git } from '../../lib/git.ts'
import { logTail } from '../../lib/log-tail.ts'
import { runGroup, sweepPidFiles } from '../../lib/process-group.ts'
import { watchSteer } from '../../lib/steer.ts'
import { debounce } from '../../lib/timers.shared.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import { PendingWork } from '../coding-tools/api.ts'
import { ConversationsApi } from '../conversations/api.ts'
import { Profile } from '../subagents/api.ts'
import { CheckCache } from '../workspaces/api.ts'
import { testCommand } from './matcher.ts'
import { OverridesAction, TestResultEntry } from './refs.ts'
import type { Override, TestResult as Result } from './refs.ts'

type Pass = {
  key: string
  command: string
  node: string
  prefix: string
  commit: string
  at: number
  ms: number
  run: string
  log: string
  tail: string
  cwd: string
}
type Joined = {
  task: TaskId
  waiters: ConversationId[]
  delivered?: ConversationId[]
  status?: Result['status']
}

async function clearPending(tx: Tx, task: TaskId, waiters: ConversationId[]) {
  const { pending } = await tx.doc(PendingWork, ROOT_CONVERSATION_ID)
  for (const id of waiters) {
    const work = pending[id]
    if (!work) continue
    delete work[String(task)]
    if (!Object.keys(work).length) delete pending[id]
  }
}

const recentPasses = 100
const recentOverrides = 200
const defaultIdleTimeoutSeconds = 600
const failureLine = /^\s*(FAIL|×|✗|✖)\s(?!failing tests:)/

const Runs = defineDoc<{ runs: Record<string, Joined> }>({
  kind: 'tester.runs',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ runs: {} }),
})
const Cache = defineDoc<{ passes: Pass[] }>({
  kind: 'tester.cache',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ passes: [] }),
})
const Overrides = defineDoc<{ rows: Override[] }>({
  kind: 'tester.overrides',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ rows: [] }),
})
export const docs = [Runs, Cache, Overrides]

export const actions = {
  overrides: implementAction(OverridesAction, async (_args, { host }) => {
    const doc = await host.harness().snapshot(Overrides, ROOT_CONVERSATION_ID, BACKGROUND_CONTEXT)
    return (doc?.rows ?? []).toReversed().slice(0, recentOverrides)
  }),
}

const runsInBackground =
  'It runs in the background, survives a restart and delivers the result as your next input (`wait: true` waits until a steer).'
const refusal = (
  command: string,
  { matched, alone, dir }: { matched: string; alone: boolean; dir?: string },
) =>
  alone
    ? `Run tests with the \`test\` tool: \`test { command: ${JSON.stringify(dir === undefined ? command.trim() : matched)}${dir === undefined ? '' : `, cwd: ${JSON.stringify(dir)}`} }\`. ${runsInBackground} To run it in bash yourself, pass \`testReason: "<why>"\` on this bash call.`
    : `This command runs tests (\`${matched}\`). Run the test command alone with the \`test\` tool (pass \`cwd\` to run in another directory, or use the package manager's own flag like \`pnpm --dir app test\`). ${runsInBackground} To run this compound command in bash, pass \`testReason: "<why>"\` on this bash call.`
const notAlone =
  '`test` runs one test command in your working directory, or in `cwd` when passed (or after `cd <checkout> &&` in a Git checkout inside the project); pass `cwd` instead of chaining `cd`, or run the compound command in bash with `testReason`.'

const isNotDirectory = (error: unknown) => errnoCode(error) === 'ENOTDIR'

async function resolveCwd(raw: string, base: string, userHome: string) {
  const trimmed = raw.trim()
  if (!trimmed) throw new Error('`cwd` must be a non-empty directory path.')
  const expanded =
    trimmed === '~'
      ? userHome
      : trimmed.startsWith('~/')
        ? join(userHome, trimmed.slice(2))
        : trimmed
  const resolved = resolve(base, expanded)
  const info = await stat(resolved).catch(ignoring(isMissing, isNotDirectory))
  if (!info) throw new Error(`\`cwd\` directory does not exist: ${resolved}`)
  if (!info.isDirectory()) throw new Error(`\`cwd\` is not a directory: ${resolved}`)
  return realpath(resolved)
}

async function checkoutIn(dir: string, roots: string[], rawDir: string) {
  const real = await realpath(dir).catch(ignoring(isMissing))
  const top =
    real &&
    (await exec('git', ['rev-parse', '--show-toplevel'], { cwd: real, timeout: 30000 }).then(
      ({ stdout }) => stdout.trim(),
      () => '',
    ))
  if (real && top === real)
    for (const root of roots) {
      const path = relative(await realpath(root), real)
      if (path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path)) return real
    }
  throw new Error(
    `\`cd ${dir}\` must name the top of a Git checkout inside ${roots.join(' or ')}; pass \`cwd: ${JSON.stringify(rawDir)}\` on the \`test\` tool instead, or run it in bash with \`testReason\`.`,
  )
}

const cacheKey = (tree: string, prefix: string, command: string, node = process.version) =>
  createHash('sha256')
    .update(JSON.stringify([tree, prefix, command, node]))
    .digest('hex')

const lastLine = (text: string) =>
  stripVTControlCharacters(text)
    .split('\n')
    .findLast((line) => line.trim())
    ?.trim()
    .slice(0, 200)

async function cleanHead(cwd: string, signal?: AbortSignal) {
  if (await git({ cwd, signal }, 'status', '--porcelain')) return undefined
  const [commit, tree, prefix = ''] = (
    await git({ cwd, signal }, 'rev-parse', 'HEAD', 'HEAD^{tree}', '--show-prefix')
  ).split('\n')
  return { commit, tree, prefix }
}

async function snapshot(cwd: string) {
  const index = join(tmpdir(), `ultimate-tester-${randomUUID()}.index`)
  const env = {
    ...process.env,
    GIT_INDEX_FILE: index,
    GIT_AUTHOR_NAME: 'Ultimate tester',
    GIT_AUTHOR_EMAIL: 'tester@ultimate.invalid',
    GIT_COMMITTER_NAME: 'Ultimate tester',
    GIT_COMMITTER_EMAIL: 'tester@ultimate.invalid',
  }
  const runGit = async (...args: string[]) =>
    (await exec('git', args, { cwd, env, timeout: 30000, maxBuffer: 1024 * 1024 })).stdout.trim()
  try {
    await runGit('read-tree', 'HEAD')
    await runGit('add', '-A')
    const tree = await runGit('write-tree')
    const commit = await runGit('commit-tree', tree, '-p', 'HEAD', '-m', 'Ultimate tester snapshot')
    return { tree, commit, prefix: await runGit('rev-parse', '--show-prefix') }
  } finally {
    await rm(index, { force: true })
  }
}

const shell = (command: string) => ['-c', `unset NODE_ENV\n${command}`]

async function noAffectedTests(select: string, commit: string, cwd: string, signal: AbortSignal) {
  const { stdout } = await exec('/bin/bash', shell(`${select} ${commit}`), {
    cwd,
    signal,
    timeout: 120000,
    maxBuffer: 16 * 1024 * 1024,
  })
  const selected = JSON.parse(stdout) as {
    whole?: { suites?: unknown[] }
    files?: Record<string, unknown[]>
  }
  const files = Object.values(selected.files ?? {})
  if (
    !Array.isArray(selected.whole?.suites) ||
    !files.length ||
    !files.every((list) => Array.isArray(list))
  )
    throw new Error(
      `it printed ${stdout.slice(0, 200)}, not {"whole": {"suites": [...]}, "files": {...}}`,
    )
  return !selected.whole.suites.length && files.every((list) => !list.length)
}

const content = (result: Result) => {
  const how = result.reused
    ? `reused a pass from ${formatAgo(result.reused.at, Date.now(), { ago: true })}${result.reused.since ? ` (no affected tests since ${result.reused.since})` : ''}`
    : `${result.status} (exit ${result.exitCode}) in ${formatDuration(result.ms)}`
  return [
    `Test run ${result.run} ${how}: ${result.command}`,
    `Log: ${result.log}`,
    ...(result.note ? [result.note] : []),
    ...(result.failed.length ? ['Failing tests:', ...result.failed] : []),
    result.tail ? `Last lines:\n${result.tail}` : '(no output)',
  ].join('\n')
}

export default function tester(
  host: Pick<
    ExtensionHost,
    | 'harness'
    | 'home'
    | 'implement'
    | 'need'
    | 'notice'
    | 'onOpen'
    | 'projectRoot'
    | 'projectSettings'
    | 'userHome'
  >,
) {
  host.implement(CheckCache, {
    async lookup(cwd, command, base, ctx) {
      const head = await cleanHead(cwd, ctx.abortSignal)
      if (!head) return undefined
      const key = cacheKey(head.tree, head.prefix, command.trim())
      const passes = (await host.harness().snapshot(Cache, ROOT_CONVERSATION_ID, ctx))?.passes ?? []
      for (let index = passes.length - 1; index >= 0; index--) {
        const pass = passes[index]
        if (pass.key !== key) continue
        if (!(await contains(cwd, base, pass.commit, ctx.abortSignal))) continue
        const summary = lastLine(pass.tail)
        return { at: pass.at, ...(summary ? { summary } : {}) }
      }
      return undefined
    },
    async record(cwd, command, result, ctx) {
      const head = await cleanHead(cwd, ctx.abortSignal)
      if (!head || head.commit !== result.expectedHead) return
      const trimmed = command.trim()
      const node = process.version
      const key = cacheKey(head.tree, head.prefix, trimmed, node)
      await host.harness().commit(async (tx) => {
        const cache = await tx.doc(Cache, ROOT_CONVERSATION_ID)
        cache.passes.push({
          key,
          command: trimmed,
          node,
          prefix: head.prefix,
          commit: head.commit,
          at: Date.now(),
          ms: Math.max(0, Math.round(result.ms)),
          run: result.run,
          log: result.log,
          tail: result.tail,
          cwd,
        })
        cache.passes.splice(0, cache.passes.length - recentPasses)
      }, ctx)
    },
  })
  const directory = join(host.home, 'tester')
  const startedHere = (name: string) => name.startsWith(`${process.pid}-`)
  host.onOpen(() =>
    sweepPidFiles(directory, startedHere).catch((error: unknown) =>
      host.notice(`Stopping test runs an earlier Ultimate left: ${String(error)}`),
    ),
  )
  const concludedWithOwners = async (tx: Tx, conversation: ConversationId) => {
    const ended = await host.need(ConversationsApi).concludedIn(tx)
    for (let id: ConversationId | undefined = conversation; id !== undefined;) {
      if (ended.has(id)) return true
      id = (await tx.conversation(id))?.owner?.conversationId
    }
    return false
  }

  const logOf = (run: string) => join(directory, `${run}.log`)

  async function runTests(
    run: string,
    command: string,
    cwd: string,
    signal: AbortSignal,
    idleMs: number,
  ): Promise<Omit<Result, 'ms' | 'note'> & { notes: (string | undefined)[] }> {
    const log = logOf(run)
    const idle = new AbortController()
    const silent = debounce(idleMs, () => idle.abort())
    let logFailed: string | undefined
    const logError = (error: unknown) => {
      logFailed ??= `Writing the log ${log} failed: ${error instanceof Error ? error.message : String(error)}`
    }
    let tail = ''
    let partial = ''
    const failed = new Set<string>()
    let exitCode = 1
    const again = existsSync(log)
      ? 'Ultimate restarted during the run; the command ran again from the start.'
      : undefined
    try {
      await mkdir(directory, { recursive: true })
      const out = createWriteStream(log)
      out.on('error', logError)
      const closed = new Promise<void>((done) => out.once('close', done))
      const onOutput = (text: string) => {
        silent()
        if (!logFailed) out.write(text)
        tail = (tail + text).slice(-8000)
        const lines = (partial + text).split('\n')
        partial = lines.pop()!.slice(-1000)
        for (const line of lines) {
          const plain = stripVTControlCharacters(line).trim()
          if (failureLine.test(plain)) failed.add(plain.slice(0, 300))
        }
      }
      silent()
      try {
        exitCode = (
          await runGroup('/bin/bash', shell(command), {
            cwd,
            pidFile: join(directory, `${process.pid}-${run}.pid`),
            signal: AbortSignal.any([signal, idle.signal]),
            onOutput,
          })
        ).code
      } catch (error) {
        signal.throwIfAborted()
        onOutput(`\n${String(error)}\n`)
      } finally {
        silent.cancel()
        out.end()
        await closed
      }
    } catch (error) {
      signal.throwIfAborted()
      logError(error)
    }
    const stalled = idle.signal.aborted
      ? `Stopped: no output for ${formatDuration(idleMs)}. A suite that is quiet longer sets tester.idleTimeout (seconds) in .ultimate/settings.json.`
      : undefined
    const lastLines = tail.trimEnd().split('\n').slice(-20).join('\n').slice(-4000)
    return {
      run,
      command,
      cwd,
      status: exitCode === 0 && !logFailed && !stalled ? 'passed' : 'failed',
      exitCode,
      log,
      failed: [...failed].slice(0, 20),
      tail: logFailed ? `${lastLines}\n${logFailed}`.trim() : lastLines,
      notes: [again, stalled, logFailed],
    }
  }

  type Input = {
    key: string
    tree: string
    command: string
    cwd: string
    node: string
    prefix: string
    commit: string
  }
  type State =
    | { phase: 'reuse' }
    | { phase: 'run'; note?: string }
    | { phase: 'deliver'; result: Result }
  const reused = (pass: Pass, run: string, since?: string): Result => ({
    run,
    command: pass.command,
    cwd: pass.cwd,
    status: 'passed',
    exitCode: 0,
    log: pass.log,
    failed: [],
    tail: pass.tail,
    ms: pass.ms,
    reused: { at: pass.at, ...(since ? { since } : {}) },
  })
  const TestRun = defineTask<Input, State, Result['status'] | null>({
    name: 'tester.run',
    version: 1,
    initial: () => ({ phase: 'reuse' }),
    phases: {
      reuse: async (task, runtime, context) => {
        const run = String(runtime.taskId)
        const { input } = task
        const passes = (await runtime.snapshot(Cache, ROOT_CONVERSATION_ID, context))?.passes ?? []
        const deliver = (result: Result) =>
          runtime.commit(
            () => ({ status: 'running', checkpoint: { phase: 'deliver', result } }),
            context,
          )
        const exact = passes.findLast((pass) => pass.key === input.key)
        if (exact) return deliver(reused(exact, run))
        const select = ((await host.projectSettings()).tester as { select?: unknown } | undefined)
          ?.select
        const earlier =
          typeof select === 'string'
            ? passes.findLast(
                (pass) =>
                  pass.command === input.command &&
                  pass.node === input.node &&
                  pass.prefix === input.prefix,
              )
            : undefined
        let note: string | undefined
        if (earlier && typeof select === 'string')
          try {
            if (await noAffectedTests(select, earlier.commit, input.cwd, runtime.signal))
              return deliver(reused(earlier, run, earlier.commit.slice(0, 7)))
          } catch (error) {
            runtime.signal.throwIfAborted()
            note = `Not reused: the selector \`${select}\` failed: ${error instanceof Error ? error.message.slice(0, 500) : String(error)}`
          }
        await runtime.commit(
          () => ({ status: 'running', checkpoint: { phase: 'run', ...(note ? { note } : {}) } }),
          context,
        )
      },
      run: async (task, runtime, context) => {
        const { input } = task
        const idleTimeout = (
          (await host.projectSettings()).tester as { idleTimeout?: unknown } | undefined
        )?.idleTimeout
        const { notes: ran, ...measured } = await runTests(
          String(runtime.taskId),
          input.command,
          input.cwd,
          runtime.signal,
          (typeof idleTimeout === 'number' ? idleTimeout : defaultIdleTimeoutSeconds) * 1000,
        )
        const result: Result = { ...measured, ms: Date.now() - task.startedAt! }
        const after =
          result.status === 'passed'
            ? await snapshot(input.cwd).then(
                ({ tree }) => tree,
                (error: unknown) => `unknown: ${String(error)}`,
              )
            : undefined
        const unchanged = after === input.tree
        const notes = [
          task.state.checkpoint.note,
          ...ran,
          result.status === 'passed' && !unchanged
            ? 'Not cached: files changed during the run.'
            : undefined,
        ].filter(Boolean)
        await runtime.commit(async (tx) => {
          if (unchanged) {
            const cache = await tx.doc(Cache, ROOT_CONVERSATION_ID)
            cache.passes.push({
              key: input.key,
              command: input.command,
              node: input.node,
              prefix: input.prefix,
              commit: input.commit,
              at: Date.now(),
              ms: result.ms,
              run: result.run,
              log: result.log,
              tail: result.tail,
              cwd: input.cwd,
            })
            cache.passes.splice(0, cache.passes.length - recentPasses)
          }
          return {
            status: 'running',
            checkpoint: {
              phase: 'deliver',
              result: { ...result, ...(notes.length ? { note: notes.join('\n') } : {}) },
            },
          }
        }, context)
      },
      deliver: async (task, runtime, context) => {
        const { key } = task.input
        const { result } = task.state.checkpoint
        const ours = (runs: { runs: Record<string, Joined> } | undefined) => {
          const entry = runs?.runs[key]
          return entry?.task === runtime.taskId ? entry : undefined
        }
        for (;;) {
          const entry = ours(await runtime.snapshot(Runs, ROOT_CONVERSATION_ID, context))
          const pending = (entry?.waiters ?? []).filter((id) => !entry?.delivered?.includes(id))
          for (const waiter of pending) {
            const handle = await runtime.conversation(waiter, context)
            await runtime.commit(async (tx) => {
              if (handle && !(await concludedWithOwners(tx, waiter)))
                await handle.admit(tx, {
                  type: 'input',
                  requestId: `tester:${result.run}`,
                  whenBusy: 'steer',
                  entry: { kind: TestResultEntry.kind, data: result },
                  content: content(result),
                })
              const saved = ours(await tx.doc(Runs, ROOT_CONVERSATION_ID))
              if (!saved) return
              saved.delivered = [...(saved.delivered ?? []), waiter]
              saved.status = result.status
              await clearPending(tx, runtime.taskId, [waiter])
            }, context)
          }
          let joinedMeanwhile = false
          await runtime.commit(async (tx) => {
            const runs = await tx.doc(Runs, ROOT_CONVERSATION_ID)
            const saved = ours(runs)
            joinedMeanwhile = !!saved?.waiters.some((id) => !saved.delivered?.includes(id))
            if (joinedMeanwhile) return undefined
            if (saved) delete runs.runs[key]
            return { status: 'terminal', outcome: { status: 'completed', result: result.status } }
          }, context)
          if (!joinedMeanwhile) return
        }
      },
    },
    abort: (task, runtime, context) =>
      runtime.commit(async (tx) => {
        const runs = await tx.doc(Runs, ROOT_CONVERSATION_ID)
        const saved = runs.runs[task.input.key]
        if (saved?.task === runtime.taskId) {
          await clearPending(tx, runtime.taskId, saved.waiters)
          delete runs.runs[task.input.key]
        }
        return { status: 'terminal', outcome: { status: 'aborted' } } as const
      }, context),
  })

  const testTool = defineTool({
    name: 'test',
    description:
      "Run a test command (pnpm test, vitest, node --test, …) in your working directory (or in `cwd` when passed) as a durable background run. It returns at once; the result (pass or fail, exit code, log, failing tests, the log's last lines) arrives as your next input, so keep working or end your turn. An identical request while one runs joins it, and a pass of the same files is reused without running. wait: true blocks until the run ends or a steering message arrives; the result still comes as the input. Anything other than a test command goes to bash.",
    parameters: obj({
      command: str({ description: 'The test command, as you would type it in bash' }),
      cwd: opt(
        str({
          description:
            'Directory to run the command in, absolute, ~/…, or relative to your working directory',
        }),
      ),
      wait: opt(bool({ description: 'Block until the run ends or a steering message arrives' })),
    }),
    async execute({ command: raw, cwd: rawCwd, wait }, api, context) {
      const asked = testCommand(raw.trim())
      if (!asked)
        throw new Error(
          `\`test\` runs only test commands (pnpm test, vitest, vp test, node --test, node scripts/test.ts); run \`${raw.trim()}\` with bash.`,
        )
      if (!asked.alone) throw new Error(notAlone)
      if (rawCwd !== undefined && asked.dir !== undefined)
        throw new Error(
          `Pass either \`cwd\` or a leading \`cd <dir> &&\`, not both; run \`test { command: ${JSON.stringify(asked.matched)}, cwd: ${JSON.stringify(rawCwd)} }\`.`,
        )
      if (!api.env) throw new Error('No execution environment is configured')
      const command = asked.dir === undefined ? raw.trim() : asked.matched
      const cwd =
        rawCwd !== undefined
          ? await resolveCwd(rawCwd, api.env.cwd, host.userHome)
          : asked.dir === undefined
            ? api.env.cwd
            : await checkoutIn(
                resolve(api.env.cwd, asked.dir),
                [...new Set([host.projectRoot, api.env.cwd])],
                asked.dir,
              )
      const { tree, commit, prefix } = await snapshot(cwd).catch((error: unknown) => {
        throw new Error(
          `\`test\` keys its runs by a Git snapshot of ${cwd}, which failed (${String(error).slice(0, 300)}); outside a Git checkout with a commit, run it in bash with testReason.`,
          { cause: error },
        )
      })
      const node = process.version
      const key = cacheKey(tree, prefix, command, node)
      const me = api.conversationId
      const { task, joined } = await api.commit(async (tx) => {
        const runs = await tx.doc(Runs, ROOT_CONVERSATION_ID)
        const recordPending = async (id: TaskId) => {
          const { pending } = await tx.doc(PendingWork, ROOT_CONVERSATION_ID)
          pending[me] = { ...pending[me], [String(id)]: 'test' }
        }
        const found = runs.runs[key]
        if (found && (await tx.task(found.task))?.state.status !== 'terminal') {
          if (!found.waiters.includes(me)) {
            found.waiters.push(me)
            await recordPending(found.task)
          }
          return { task: found.task, joined: true }
        }
        const id = await tx.createTask(
          TestRun,
          { key, tree, command, cwd, node, prefix, commit },
          {
            conversationId: ROOT_CONVERSATION_ID,
            ownership: { kind: 'conversation' },
            background: true,
          },
        )
        runs.runs[key] = { task: id, waiters: [me] }
        await recordPending(id)
        return { task: id, joined: false }
      }, context)
      const text = (line: string) => ({
        output: [{ type: 'text' as const, text: line }],
      })
      if (!wait)
        return text(
          `${joined ? 'Joined' : 'Running'} ${command} as test run ${task}. Its result arrives as your next input; keep working or end your turn.`,
        )
      const { context: waiting, cancel } = withCancel(context)
      const stopSteer = await watchSteer(api, context, () =>
        cancel(new Error('Released by a steering message')),
      )
      try {
        await api.waitForTask(task, waiting)
      } catch (error) {
        if (context.abortSignal?.aborted || !waiting.abortSignal?.aborted) throw error
      } finally {
        await stopSteer()
      }
      const record = await api.getTask(task, context)
      const entry = (await api.snapshot(Runs, ROOT_CONVERSATION_ID, context))?.runs[key]
      const outcome = record?.state.status === 'terminal' ? record.state.outcome : undefined
      const status = outcome
        ? outcome.status === 'completed'
          ? String(outcome.result)
          : outcome.status
        : entry?.task === task && entry.delivered?.includes(me)
          ? entry.status
          : undefined
      if (status) return text(`Finished: ${status}, the result follows`)
      const log = logOf(String(task))
      const tail = await logTail(log)
      return text(
        [
          record?.startedAt === undefined
            ? `Test run ${task} has not started yet: ${command}`
            : `Test run ${task} is still running (${formatDuration(Date.now() - record.startedAt)} so far): ${command}`,
          `Log: ${log}`,
          tail ? `Last lines:\n${tail}` : '(no output yet)',
          'Its result arrives as your next input when it ends.',
        ].join('\n'),
      )
    },
  })

  return defineExtension({
    name: 'tester',
    tasks: [TestRun],
    tools: [testTool],
    wraps: [
      wrapTool(createBashTool(), (bash) => {
        const base = bash.parameters as { properties: Record<string, unknown> }
        return {
          ...bash,
          parameters: {
            ...base,
            properties: {
              ...base.properties,
              testReason: str({
                description:
                  'Only to run a test command in bash instead of the `test` tool: why it must run here. It is logged.',
              }),
            },
          },
          async execute(withReason, api, context) {
            const { testReason, ...args } = withReason as typeof withReason & {
              testReason?: string
            }
            const matched = testCommand(args.command)
            if (matched && !testReason?.trim()) throw new Error(refusal(args.command, matched))
            if (matched && testReason) {
              const profile = await api.snapshot(Profile, api.conversationId, context)
              await api.commit(async (tx) => {
                const { rows } = await tx.doc(Overrides, ROOT_CONVERSATION_ID)
                rows.push({
                  conversation: api.conversationId,
                  agent: profile?.definition ?? null,
                  at: Date.now(),
                  cwd: api.env?.cwd ?? '',
                  command: args.command,
                  reason: testReason.trim(),
                })
                rows.splice(0, rows.length - recentOverrides)
              }, context)
            }
            return bash.execute(args, api, context)
          },
        }
      }),
    ],
  })
}
