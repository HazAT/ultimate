import type {
  ConversationId,
  EntryId,
  EntryRecord,
  GenerationResult,
  SubmissionId,
  TaskId,
  Tx,
} from '@earendil-works/pi-durable'
import { awaitWithContext } from '@earendil-works/chord/context'
import type { Context } from '@earendil-works/chord/context'
import { defineTask, InboxDoc, LiveDoc, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import { parseTaskId } from '../../lib/ids.shared.ts'
import { BackgroundGroups, PendingWork } from '../coding-tools/api.ts'
import { onCommit } from '../../lib/commits.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { ConversationsApi } from '../conversations/api.ts'
import { MessageEntry } from '../entries/api.ts'
import { Subagents } from '../subagents/api.ts'
import { WorkspacesApi } from '../workspaces/api.ts'
import { Messages } from './api.ts'
import { answerText } from './answer.ts'
import { isOpen } from '../../lib/message-state.shared.ts'
import { terminal } from './log.ts'
import type { Message } from './api.ts'
import { send } from './send.ts'
import { Started } from './addresses.ts'
import { scanNonterminalTasks } from './tasks.ts'
import { childOf, subagentAnswer, taken } from './children.ts'
import { routeRequest } from './delivery.ts'

async function ownWork(tx: Tx, id: ConversationId, backgroundGroups: boolean) {
  if ((await tx.doc(LiveDoc, id)).run) return 'its run is going'
  if ((await tx.doc(InboxDoc, id)).items.length) return 'it has queued input'
  if ((await scanNonterminalTasks(tx, 'ultimate.subagent-reporter', id)).length)
    return 'it waits for a subagent to answer'
  const test = await pendingWork(tx, id)
  if (test) return `it waits for a test result (task ${test})`
  const groups = backgroundGroups
    ? (await tx.doc(BackgroundGroups, ROOT_CONVERSATION_ID)).started[id]
    : undefined
  if (groups?.length) return `its background command ${groups.join(', ')} still runs`
  return undefined
}

async function pendingWork(tx: Tx, id: ConversationId) {
  for (const task of Object.keys(
    (await tx.doc(PendingWork, ROOT_CONVERSATION_ID)).pending[id] ?? {},
  )) {
    const status = (await tx.task(parseTaskId(Number(task))))?.state.status
    if (status !== undefined && status !== 'terminal') return task
  }
  return undefined
}

async function concludedOrWorkUnderway(
  host: ExtensionHost,
  tx: Tx,
  id: ConversationId,
): Promise<boolean> {
  const concludedByLandingOrUser = (await host.need(ConversationsApi).concludedIn(tx)).has(id)
  if (concludedByLandingOrUser) return true
  if (await host.need(WorkspacesApi).landingPending(tx, id)) return true
  return (await underway(tx, id, false)) !== undefined
}

function directUserInput(entry: EntryRecord | undefined): boolean {
  return (
    entry?.kind === 'pi.user' && typeof (entry.data as { device?: unknown })?.device === 'string'
  )
}

function userCardAnswer(entry: EntryRecord | undefined): boolean {
  return MessageEntry.is(entry) && entry.data.from === 'user' && entry.data.re !== undefined
}

async function answersOnlyQuietUserChat(
  host: ExtensionHost,
  tx: Tx,
  id: ConversationId,
  inputs: { entry: EntryId }[],
): Promise<boolean> {
  const entries = await Promise.all(inputs.map(({ entry }) => tx.entry(entry)))
  if (entries.every(directUserInput)) return true
  if (!(await host.need(ConversationsApi).concludedOnceIn(tx)).has(id)) return false
  return entries.every((entry) => directUserInput(entry) || userCardAnswer(entry))
}

export const working = (tx: Tx, id: ConversationId) => underway(tx, id, true)

const party = (side: Message['to']) => (typeof side === 'number' ? `#${side}` : side)

async function underway(
  tx: Tx,
  id: ConversationId,
  backgroundGroups: boolean,
): Promise<string | undefined> {
  const own = await ownWork(tx, id, backgroundGroups)
  if (own) return own
  const log = await tx.doc(Messages, ROOT_CONVERSATION_ID)
  const asked = log.messages.find((m) => m.from === id && isOpen(m))
  if (asked) return `it waits for ${party(asked.to)} to answer message ${asked.id}`
  const reply = log.messages.find((m) => m.to === id && m.re !== undefined && m.state === 'sent')
  if (reply) return `a reply (message ${reply.id}) is on its way to it`
  return busyDescendant(tx, id, backgroundGroups)
}
async function busyDescendant(
  tx: Tx,
  id: ConversationId,
  backgroundGroups: boolean,
): Promise<string | undefined> {
  const { messages } = await tx.doc(Messages, ROOT_CONVERSATION_ID)
  for (const child of Object.values((await tx.doc(Subagents, id)).agents)) {
    const at = child.conversationId
    const own = await ownWork(tx, at, backgroundGroups)
    if (own) return `subagent #${at}: ${own}`
    if ((await scanNonterminalTasks(tx, 'board.route', at)).length)
      return `subagent #${at}: its answer is being routed`
    if (messages.some((m) => m.from === at && m.report && m.state === 'sent'))
      return `subagent #${at}: its report is on its way`
    const below = await busyDescendant(tx, at, backgroundGroups)
    if (below) return below
  }
  return undefined
}

interface Route {
  to: ConversationId
  text: string
  requestId: string
  steer?: boolean
  options: {
    note?: boolean
    report?: boolean
    routed?: EntryId
  }
}

async function outputsPlaced(host: ExtensionHost, branch: ConversationId, ctx: Context) {
  const placing = ({ input, state }: { input: unknown; state: { status: string } }) => {
    if (state.status === 'terminal') return false
    const { message } = input as { message: Message }
    const { phase, submission } =
      (state as { checkpoint?: { phase?: string; submission?: number } }).checkpoint ?? {}
    return (
      message.from === branch &&
      message.report === true &&
      phase === 'deliver' &&
      submission === undefined
    )
  }
  for (;;) {
    const deliveryChanged = Promise.withResolvers<void>()
    const unsubscribe = onCommit(host.harness(), (publication) => {
      if (
        publication.changes.some(
          (change) => change.type === 'task' && change.value.kind === 'board.delivery',
        )
      )
        deliveryChanged.resolve()
    })
    try {
      const unplaced = await host
        .harness()
        .commit(
          async (tx) =>
            (await scanNonterminalTasks(tx, 'board.delivery', ROOT_CONVERSATION_ID)).some(placing),
          ctx,
        )
      if (!unplaced) return
      await awaitWithContext(deliveryChanged.promise, ctx)
    } finally {
      unsubscribe()
    }
  }
}

export function route(host: ExtensionHost) {
  return defineTask<
    {
      generation: TaskId<GenerationResult>
      inputs: SubmissionId[]
      by: ConversationId
      after?: TaskId<null>
    },
    | { phase: 'observe' }
    | { phase: 'answered' }
    | { phase: 'forward'; routes: Route[] }
    | { phase: 'landed' },
    null
  >({
    name: 'board.route',
    version: 1,
    initial: () => ({ phase: 'observe' }),
    phases: {
      observe: (task, runtime, ctx) =>
        runtime.commit(
          () => ({
            status: 'waiting',
            checkpoint: { phase: 'answered' },
            on: [task.input.generation, ...(task.input.after ? [task.input.after] : [])],
            policy: 'allSettled',
          }),
          ctx,
        ),
      answered: async (task, runtime, ctx) => {
        const [outcome] = await runtime.outcomes([task.input.generation], ctx)
        const answer = outcome.status === 'completed' ? outcome.result.entryId : undefined
        const id = runtime.conversationId
        await runtime.commit(async (tx) => {
          if (answer === undefined) return terminal
          const by = await host.need(ConversationsApi).ownerIn(tx, task.input.by)
          const inputs = await Promise.all(
            task.input.inputs.map((submission) => tx.submission(submission)),
          )
          const handle = async (): Promise<Route[]> => {
            const inputsSettledByThisAnswer = inputs.flatMap((input) =>
              input?.type === 'input' && input.status === 'done' && input.answer === answer
                ? [{ entry: input.entry, submission: input.id }]
                : [],
            )
            if (!inputsSettledByThisAnswer.length) return []
            const message = (await tx.entry(answer))?.model?.[0]
            const child = await childOf(tx, id)
            if (child)
              return taken(child.seen, answer)
                ? []
                : [
                    {
                      to: by,
                      text: subagentAnswer(message?.role === 'assistant' ? message : undefined),
                      requestId: routeRequest(answer),
                      steer: true,
                      options: { note: false, report: true, routed: answer },
                    },
                  ]
            const text =
              message?.role === 'assistant' &&
              message.stopReason !== 'error' &&
              message.stopReason !== 'aborted'
                ? await answerText(tx, id, answer)
                : ''
            if (!text.trim()) return []
            const report =
              !(await concludedOrWorkUnderway(host, tx, id)) &&
              !(await answersOnlyQuietUserChat(host, tx, id, inputsSettledByThisAnswer))
            return [
              {
                to: by,
                text,
                requestId: `route:${answer}`,
                options: { note: !report, report, routed: answer },
              },
            ]
          }
          const routes = await handle()
          return routes.length
            ? { status: 'running', checkpoint: { phase: 'forward', routes } }
            : { status: 'running', checkpoint: { phase: 'landed' } }
        }, ctx)
      },
      forward: async (task, runtime, ctx) => {
        for (const { to, text, requestId, steer, options } of task.state.checkpoint.routes) {
          if (!text.trim()) continue
          const id = runtime.conversationId
          await send(host, id, { to: `#${to}`, text, reply: false, steer }, ctx, {
            requestId,
            ...options,
            ...(steer
              ? {}
              : {
                  stillReports: async (tx: Tx) => !(await concludedOrWorkUnderway(host, tx, id)),
                }),
          })
        }
        await runtime.commit(() => ({ status: 'running', checkpoint: { phase: 'landed' } }), ctx)
      },
      landed: async (task, runtime, ctx) => {
        const id = runtime.conversationId
        if (
          await host
            .need(WorkspacesApi)
            .get(id, ctx)
            .then((own) => own?.landedOpen)
        ) {
          await outputsPlaced(host, id, ctx)
          await host
            .need(WorkspacesApi)
            .settleLanded(id, ctx, async (tx) => (await tx.doc(Started, id)).lastRoute === task.id)
        }
        await runtime.commit(() => terminal, ctx)
      },
    },
    abort: (_task, runtime, ctx) =>
      runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), ctx),
  })
}
