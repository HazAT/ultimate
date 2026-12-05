import { createWriteStream } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { withCancel } from '@earendil-works/chord/context'
import { bool, obj, opt, str } from '@earendil-works/pi-schema'
import {
  defineExtension,
  defineTask,
  defineTool,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import type { ConversationId, TaskId, Tx } from '@earendil-works/pi-durable'
import { meansNone } from '../../lib/errors.shared.ts'
import { formatDuration } from '../../lib/format.shared.ts'
import { runGroup, sweepPidFiles } from '../../lib/process-group.ts'
import { watchSteer } from '../../lib/steer.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { PendingWork } from '../coding-tools/api.ts'
import { ConversationsApi } from '../conversations/api.ts'
import { AntigravityResultEntry } from './refs.ts'
import type { AntigravityResult as Result } from './refs.ts'

const command = () => process.env.ULTIMATE_AGY_COMMAND || 'agy'
const telemetry =
  "Antigravity's telemetry is an account setting (agy's /config); while it is on, Google may use the task and the code agy reads for training."

type Input = { task: string; cwd: string; conversation?: string; caller: ConversationId }
type State = { phase: 'run'; conversation?: string } | { phase: 'deliver'; result: Result }

type Event = {
  event?: string
  conversation_id?: string
  result?: {
    conversation_id?: string
    status?: string
    response?: string
    error?: string
    usage?: { total_tokens?: number }
  }
}

const parse = (line: string): Event | undefined => {
  if (!line.trim().startsWith('{')) return undefined
  try {
    return JSON.parse(line) as Event
  } catch (error) {
    return meansNone(error)
  }
}

export function agyArgs(task: string, conversation?: string) {
  return [
    '-p',
    task,
    '--output-format',
    'stream-json',
    '--dangerously-skip-permissions',
    ...(conversation ? ['--conversation', conversation] : []),
  ]
}

const content = (result: Result) =>
  [
    `Antigravity run ${result.run} ${result.status} in ${formatDuration(result.ms)}${result.tokens === undefined ? '' : `, ${result.tokens} tokens`}${result.conversation ? ` (agy conversation ${result.conversation}; pass it as \`conversation\` to continue)` : ''}.`,
    `Log: ${result.log}`,
    ...(result.error ? [`Error: ${result.error}`] : []),
    result.response ? `Response:\n${result.response}` : '(no response)',
  ].join('\n')

async function clearPending(tx: Tx, caller: ConversationId, task: TaskId) {
  const { pending } = await tx.doc(PendingWork, ROOT_CONVERSATION_ID)
  const work = pending[caller]
  if (!work) return
  delete work[`agy:${task}`]
  if (!Object.keys(work).length) delete pending[caller]
}

export default function antigravity(
  host: Pick<ExtensionHost, 'harness' | 'home' | 'need' | 'notice' | 'onOpen'>,
) {
  const directory = join(host.home, 'antigravity')
  host.onOpen(() =>
    sweepPidFiles(directory, (name) => name.startsWith(`${process.pid}-`)).catch((error: unknown) =>
      host.notice(`Stopping Antigravity runs an earlier Ultimate left: ${String(error)}`),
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

  const Run = defineTask<Input, State, string>({
    name: 'antigravity.run',
    version: 1,
    initial: () => ({ phase: 'run' }),
    phases: {
      run: async (task, runtime, context) => {
        const run = String(runtime.taskId)
        const { input } = task
        const log = join(directory, `${run}.log`)
        const base = { run, task: input.task, cwd: input.cwd, log }
        const deliver = (result: Result) =>
          runtime.commit(
            () => ({ status: 'running', checkpoint: { phase: 'deliver', result } }),
            context,
          )
        const startedAt = await runtime.memo('started', Date.now(), context)
        if (await runtime.memo<boolean>('spawned', context)) {
          const known = task.state.checkpoint.conversation ?? input.conversation
          return deliver({
            ...base,
            status: 'interrupted',
            ...(known ? { conversation: known } : {}),
            response: '',
            error: `Ultimate restarted while agy was working, so the run was stopped and not repeated; it may have left partial changes in ${input.cwd}.${known ? ' Call antigravity again with this conversation to continue it.' : ''}`,
            ms: Date.now() - startedAt,
          })
        }
        await runtime.memo('spawned', true, context)
        await mkdir(directory, { recursive: true })
        const out = createWriteStream(log)
        const closed = new Promise<void>((done) => out.once('close', done))
        let logFailed: string | undefined
        out.on('error', (error) => {
          logFailed ??= `Writing the log ${log} failed: ${error.message}`
        })
        const write = (text: string) => {
          if (!logFailed) out.write(text)
        }
        let checkpointFailed: unknown
        let partial = ''
        let stderr = ''
        let last: Event['result']
        let conversation = input.conversation
        let recorded: Promise<void> = Promise.resolve()
        const onLine = (line: string) => {
          const event = parse(line)
          if (event?.event === 'init' && event.conversation_id && !conversation) {
            conversation = event.conversation_id
            const id = conversation
            recorded = runtime
              .commit(
                () => ({ status: 'running', checkpoint: { phase: 'run', conversation: id } }),
                context,
              )
              .then(meansNone, (error: unknown) => {
                checkpointFailed = error
              })
          }
          if (event?.event === 'result') last = event.result
        }
        let exitCode = 1
        let spawnError: string | undefined
        try {
          exitCode = (
            await runGroup(command(), agyArgs(input.task, input.conversation), {
              cwd: input.cwd,
              pidFile: join(directory, `${process.pid}-${run}.pid`),
              signal: runtime.signal,
              onStderr: (text) => {
                write(text)
                stderr = (stderr + text).slice(-4000)
              },
              onOutput: (text) => {
                write(text)
                const lines = (partial + text).split('\n')
                partial = lines.pop()!
                for (const line of lines) onLine(line)
              },
            })
          ).code
          onLine(partial)
        } catch (error) {
          runtime.signal.throwIfAborted()
          spawnError = String(error)
        } finally {
          out.end()
          await closed
          await recorded
        }
        if (checkpointFailed) throw checkpointFailed
        const tail = stderr.trim().split('\n').slice(-10).join('\n')
        const failure =
          exitCode === 127 || /ENOENT/.test(spawnError ?? '')
            ? `\`${command()}\` was not found: install the Antigravity CLI and log in by running \`agy\` once.`
            : /authentication required/i.test(`${last?.error ?? ''}\n${stderr}`)
              ? 'agy is not logged in: run `agy` once interactively to log in, then call antigravity again.'
              : spawnError ||
                (exitCode !== 0 || !last
                  ? `agy exited ${exitCode}: ${last?.error || tail || 'no output'}. Its full output is in ${log}; fix the cause it names and call antigravity again${conversation ? ' with this conversation to continue' : ''}.`
                  : last.error)
        const error = [failure, logFailed].filter(Boolean).join('\n') || undefined
        const tokens = last?.usage?.total_tokens
        return deliver({
          ...base,
          status: last?.status ?? 'failed',
          ...(last?.conversation_id || conversation
            ? { conversation: last?.conversation_id || conversation }
            : {}),
          response: last?.response ?? '',
          ...(error ? { error } : {}),
          exitCode,
          ms: Date.now() - startedAt,
          ...(tokens === undefined ? {} : { tokens }),
        })
      },
      deliver: async (task, runtime, context) => {
        const { result } = task.state.checkpoint
        const { caller } = task.input
        const handle = await runtime.conversation(caller, context)
        await runtime.commit(async (tx) => {
          if (handle && !(await concludedWithOwners(tx, caller)))
            await handle.admit(tx, {
              type: 'input',
              requestId: `antigravity:${result.run}`,
              whenBusy: 'steer',
              entry: { kind: AntigravityResultEntry.kind, data: result },
              content: content(result),
            })
          await clearPending(tx, caller, runtime.taskId)
          return { status: 'terminal', outcome: { status: 'completed', result: result.status } }
        }, context)
      },
    },
    abort: (task, runtime, context) =>
      runtime.commit(async (tx) => {
        await clearPending(tx, task.input.caller, runtime.taskId)
        return { status: 'terminal', outcome: { status: 'aborted' } } as const
      }, context),
  })

  const tool = defineTool({
    name: 'antigravity',
    deferred: true,
    description: `Hand a whole task to Google's Antigravity agent: runs the unmodified \`agy -p <task>\` (all its tool permissions granted) in your working directory as a durable background run. agy works with its own tools, model and history; it sees only the task text, so write it self-contained. It returns at once and the result (agy's status, its answer, its conversation id) arrives as your next input; wait: true blocks until it ends or a steering message arrives. Pass conversation to continue an earlier agy conversation. A restart stops a run and never repeats it. Call it from a worktree when agy should change files. ${telemetry}`,
    parameters: obj({
      task: str({ description: 'The task for agy, self-contained' }),
      conversation: opt(str({ description: 'An agy conversation id to continue' })),
      wait: opt(bool({ description: 'Block until the run ends or a steering message arrives' })),
    }),
    async execute({ task: text, conversation, wait }, api, context) {
      if (!text.trim()) throw new Error('Give agy a task')
      if (!api.env) throw new Error('No execution environment is configured')
      const caller = api.conversationId
      const task = await api.commit(async (tx) => {
        const id = await tx.createTask(
          Run,
          { task: text, cwd: api.env!.cwd, caller, ...(conversation ? { conversation } : {}) },
          {
            conversationId: ROOT_CONVERSATION_ID,
            ownership: { kind: 'conversation' },
            background: true,
          },
        )
        const { pending } = await tx.doc(PendingWork, ROOT_CONVERSATION_ID)
        pending[caller] = { ...pending[caller], [`agy:${id}`]: 'agy' }
        return id
      }, context)
      const reply = (line: string) => ({ output: [{ type: 'text' as const, text: line }] })
      if (!wait)
        return reply(
          `Antigravity run ${task} started. Its result arrives as your next input; keep working or end your turn.`,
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
      const outcome = record?.state.status === 'terminal' ? record.state.outcome : undefined
      return reply(
        outcome
          ? `Finished: ${outcome.status === 'completed' ? outcome.result : outcome.status}, the result follows`
          : 'Released by a steer; the result arrives as an input when the run ends',
      )
    },
  })

  return defineExtension({ name: 'antigravity', tasks: [Run], tools: [tool] })
}
