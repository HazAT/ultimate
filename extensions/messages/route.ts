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

async function hasRunQueuedInputOrWakeTask(tx: Tx, id: ConversationId, backgroundGroups: boolean) {
  if ((await tx.doc(LiveDoc, id)).run || (await tx.doc(InboxDoc, id)).items.length) return true
  if ((await scanNonterminalTasks(tx, 'ultimate.subagent-reporter', id)).length) return true
  if (await hasPendingWork(tx, id)) return true
  return (
    backgroundGroups &&
    Boolean((await tx.doc(BackgroundGroups, ROOT_CONVERSATION_ID)).started[id]?.length)
  )
}

async function hasPendingWork(tx: Tx, id: ConversationId) {
  for (const task of Object.keys(
    (await tx.doc(PendingWork, ROOT_CONVERSATION_ID)).pending[id] ?? {},
  )) {
    const status = (await tx.task(parseTaskId(Number(task))))?.state.status
    if (status !== undefined && status !== 'terminal') return true
  }
  return false
}

async function hasOpenQuestion(tx: Tx, id: ConversationId): Promise<boolean> {
  const { messages } = await tx.doc(Messages, ROOT_CONVERSATION_ID)
  return messages.some(
    (m) =>
      (m.from === id && isOpen(m)) || (m.to === id && m.re !== undefined && m.state === 'sent'),
  )
}

async function concludedOrWaitingOnUser(
  host: ExtensionHost,
  tx: Tx,
  id: ConversationId,
): Promise<boolean> {
  if ((await host.need(ConversationsApi).concludedIn(tx)).has(id)) return true
  return hasOpenQuestion(tx, id)
}

async function concludedOrWorkUnderway(
  host: ExtensionHost,
  tx: Tx,
  id: ConversationId,
): Promise<boolean> {
  const concludedByLandingOrUser = (await host.need(ConversationsApi).concludedIn(tx)).has(id)
  if (concludedByLandingOrUser) return true
  if (await host.need(WorkspacesApi).landingPending(tx, id)) return true
  return busy(tx, id, false)
}

const CONTINUATION_INPUTS = new Set([
  'lineage.woken',
  'workspaces.lander',
  'watchdog.failure',
  'tester.result',
])

function directUserInput(entry: EntryRecord | undefined): boolean {
  return (
    entry?.kind === 'pi.user' && typeof (entry.data as { device?: unknown })?.device === 'string'
  )
}

function userCardAnswer(entry: EntryRecord | undefined): boolean {
  return MessageEntry.is(entry) && entry.data.from === 'user' && entry.data.re !== undefined
}

async function answersStarterWork(
  host: ExtensionHost,
  tx: Tx,
  id: ConversationId,
  by: ConversationId,
  inputs: { entry: EntryId }[],
): Promise<boolean> {
  const entries = await Promise.all(inputs.map(({ entry }) => tx.entry(entry)))
  const conversations = host.need(ConversationsApi)
  const concludedOnce = (await conversations.concludedOnceIn(tx)).has(id)
  const children = (await tx.doc(Subagents, id)).agents
  for (const entry of entries) {
    if (!entry) continue
    if (entry.kind === 'pi.user') {
      if (!directUserInput(entry)) return true
      continue
    }
    if (CONTINUATION_INPUTS.has(entry.kind)) return true
    if (MessageEntry.is(entry)) {
      if (userCardAnswer(entry)) {
        if (!concludedOnce) return true
        continue
      }
      if (typeof entry.data.from === 'number') {
        if (String(entry.data.from) in children) return true
        if ((await conversations.ownerIn(tx, entry.data.from)) === by) return true
      }
    }
  }
  return false
}

export const working = (tx: Tx, id: ConversationId) => busy(tx, id, true)

async function busy(tx: Tx, id: ConversationId, backgroundGroups: boolean): Promise<boolean> {
  if (await hasRunQueuedInputOrWakeTask(tx, id, backgroundGroups)) return true
  if (await hasOpenQuestion(tx, id)) return true
  return hasBusyDescendant(tx, id, backgroundGroups)
}
async function hasBusyDescendant(
  tx: Tx,
  id: ConversationId,
  backgroundGroups: boolean,
): Promise<boolean> {
  const { messages } = await tx.doc(Messages, ROOT_CONVERSATION_ID)
  for (const child of Object.values((await tx.doc(Subagents, id)).agents))
    if (
      (await hasRunQueuedInputOrWakeTask(tx, child.conversationId, backgroundGroups)) ||
      (await scanNonterminalTasks(tx, 'board.route', child.conversationId)).length ||
      messages.some((m) => m.from === child.conversationId && m.report && m.state === 'sent') ||
      (await hasBusyDescendant(tx, child.conversationId, backgroundGroups))
    )
      return true
  return false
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
            const started = await tx.doc(Started, id)
            const underway = await concludedOrWorkUnderway(host, tx, id)
            const starterWork = await answersStarterWork(
              host,
              tx,
              id,
              by,
              inputsSettledByThisAnswer,
            )
            const report = !underway && (starterWork || Boolean(started.reportOwed))
            if (report || (await concludedOrWaitingOnUser(host, tx, id))) delete started.reportOwed
            else if (starterWork) started.reportOwed = true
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
                  stillReports: async (tx: Tx) => {
                    if (!(await concludedOrWorkUnderway(host, tx, id))) return true
                    if (!(await concludedOrWaitingOnUser(host, tx, id)))
                      (await tx.doc(Started, id)).reportOwed = true
                    return false
                  },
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
