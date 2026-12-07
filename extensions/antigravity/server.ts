import { withCancel } from '@earendil-works/chord/context'
import { bool, int, obj, opt, str } from '@earendil-works/pi-schema'
import {
  defineExtension,
  defineTask,
  defineTool,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import type { ConversationId, TaskId, Tx } from '@earendil-works/pi-durable'
import { formatDuration } from '../../lib/format.shared.ts'
import { parseConversationId } from '../../lib/ids.shared.ts'
import { watchSteer } from '../../lib/steer.ts'
import { shortTitle } from '../../lib/title.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { AcpApi } from '../acp/api.ts'
import type { AcpTurnResult } from '../acp/api.ts'
import { PendingWork } from '../coding-tools/api.ts'
import { ConversationsApi } from '../conversations/api.ts'
import { AntigravityResultEntry } from './refs.ts'
import type { AntigravityResult as Result } from './refs.ts'

const telemetry =
  "Antigravity's telemetry is an account setting (agy's /config); while it is on, Google may use the task and the code agy reads for training."

type Input = { task: string; cwd: string; conversation?: ConversationId; caller: ConversationId }
type State = { phase: 'run'; conversation?: ConversationId } | { phase: 'deliver'; result: Result }

const content = (result: Result) =>
  [
    `Antigravity run ${result.run} ${result.status} in ${formatDuration(result.ms)}${result.tokens === undefined ? '' : `, ${result.tokens} tokens`}${result.conversation ? ` (Ultimate ACP conversation #${result.conversation}; pass its id as \`conversation\` to continue)` : ''}.`,
    ...(result.error ? [`Error: ${result.error}`] : []),
    result.response ? `Response:\n${result.response}` : '(no response)',
  ].join('\n')

async function clearPending(tx: Tx, caller: ConversationId, task: TaskId) {
  const { pending } = await tx.doc(PendingWork, ROOT_CONVERSATION_ID)
  const work = pending[caller]
  if (!work) return
  delete work[String(task)]
  if (!Object.keys(work).length) delete pending[caller]
}

export default function antigravity(host: Pick<ExtensionHost, 'need'>) {
  const acp = host.need(AcpApi)
  const conversations = host.need(ConversationsApi)
  const concludedWithOwners = async (tx: Tx, conversation: ConversationId) => {
    const ended = await conversations.concludedIn(tx)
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
        const { cwd, caller } = input
        const base = { run, task: input.task, cwd }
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
        let conversation = input.conversation
        let result: AcpTurnResult
        try {
          if (conversation === undefined) {
            conversation = await acp.start(
              { cwd, caller, skipPermissions: true, title: shortTitle(input.task) },
              runtime.signal,
            )
            const id = conversation
            await runtime.commit(
              () => ({ status: 'running', checkpoint: { phase: 'run', conversation: id } }),
              context,
            )
          }
          runtime.signal.throwIfAborted()
          result = await acp.prompt(conversation, input.task, caller, runtime.signal)
        } catch (error) {
          runtime.signal.throwIfAborted()
          result = {
            stopReason: 'error',
            response: '',
            error: error instanceof Error ? error.message : String(error),
          }
        }
        return deliver({
          ...base,
          status: result.stopReason === 'end_turn' ? 'SUCCESS' : result.stopReason,
          ...(conversation === undefined ? {} : { conversation }),
          response: result.response,
          ...(result.error ? { error: result.error } : {}),
          ms: Date.now() - startedAt,
          ...(result.tokens === undefined ? {} : { tokens: result.tokens }),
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
    description: `Hand a whole task to Google's Antigravity agent through \`agy acp\` in your working directory, with Antigravity's tool permissions skipped. It gets its own tools and your eligible Ultimate tools over MCP. No system prompt or transcript is passed, so make the task self-contained. The tool returns at once; the status, answer and Ultimate conversation id arrive as your next input. Set wait: true to wait for the outcome or a steer. Pass conversation to continue an earlier Antigravity conversation you started. A restart stops the turn and never repeats the prompt. Call from a worktree when Antigravity should change files. ${telemetry}`,
    parameters: obj({
      task: str({ description: 'The task for agy, self-contained' }),
      conversation: opt(
        int({ minimum: 1, description: 'The Ultimate ACP conversation id to continue' }),
      ),
      wait: opt(bool({ description: 'Block until the run ends or a steering message arrives' })),
    }),
    async execute({ task: text, conversation, wait }, api, context) {
      if (!text.trim()) throw new Error('Give agy a task')
      if (!api.env) throw new Error('No execution environment is configured')
      const caller = api.conversationId
      const task = await api.commit(async (tx) => {
        const id = await tx.createTask(
          Run,
          {
            task: text,
            cwd: api.env!.cwd,
            caller,
            ...(conversation === undefined
              ? {}
              : { conversation: parseConversationId(conversation) }),
          },
          {
            conversationId: ROOT_CONVERSATION_ID,
            ownership: { kind: 'conversation' },
            background: true,
          },
        )
        const { pending } = await tx.doc(PendingWork, ROOT_CONVERSATION_ID)
        pending[caller] = { ...pending[caller], [String(id)]: 'agy' }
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
