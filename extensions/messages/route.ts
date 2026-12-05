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
import { onCommit } from '../../lib/commits.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { ConversationsApi } from '../conversations/api.ts'
import { MessageEntry } from '../entries/api.ts'
import { Subagents } from '../subagents/api.ts'
import { WorkspacesApi } from '../workspaces/api.ts'
import { Messages } from './api.ts'
import { answerText } from './answer.ts'
import { isOpen } from '../../lib/message-state.shared.ts'
import { append, terminal } from './log.ts'
import { delivery } from './delivery.ts'
import type { Message } from './api.ts'
import { send } from './send.ts'
import { Started } from './addresses.ts'
import { scanNonterminalTasks } from './tasks.ts'

async function hasRunQueuedInputOrWakeTask(tx: Tx, id: ConversationId, notifies: boolean) {
  if ((await tx.doc(LiveDoc, id)).run || (await tx.doc(InboxDoc, id)).items.length) return true
  if ((await scanNonterminalTasks(tx, 'ultimate.subagent-reporter', id)).length) return true
  return (
    notifies &&
    (await scanNonterminalTasks(tx, 'lineage.notify', id)).some(
      (task) => (task.input as { wake?: unknown }).wake !== false,
    )
  )
}

export async function concludedOrWorkUnderway(
  host: ExtensionHost,
  tx: Tx,
  id: ConversationId,
): Promise<boolean> {
  const concludedByLandingOrUser = (await host.need(ConversationsApi).concludedIn(tx)).has(id)
  if (concludedByLandingOrUser) return true
  if (await host.need(WorkspacesApi).landingPending(tx, id)) return true
  return busy(tx, id, false)
}

/**
 * A line that carries decisions for the starter: `Decisions:`, `## Decisions` or `- **Decisions:** …`, but not
 * `Decisions: none`. Such an answer reports even while the branch waits, since the starter must weigh in.
 */
const DECISIONS = /^[\s#>*-]*Decisions\b(?![*:\s]*none\b)/im

/** A one-way report from branch `id` to its starter `by`, delivered by its own durable task. */
export async function reportToStarter(
  host: ExtensionHost,
  tx: Tx,
  id: ConversationId,
  by: ConversationId,
  text: string,
) {
  const message = await append(tx, {
    from: id,
    to: by,
    text,
    reply: false,
    state: 'sent',
    report: true,
  })
  await tx.createTask(
    delivery(host),
    { message, steer: false, note: false, fromLabel: `#${id}`, toLabel: `#${by}` },
    {
      conversationId: ROOT_CONVERSATION_ID,
      ownership: { kind: 'conversation' },
      background: true,
    },
  )
}

/**
 * Inside `tx`: when nothing of branch `id` waits or is under way, report the answer held while it waited, once.
 * `reasons` names the waits that just ended.
 */
export async function releaseHeld(
  host: ExtensionHost,
  tx: Tx,
  id: ConversationId,
  reasons?: string,
) {
  const started = await tx.doc(Started, id)
  const { held, by } = started
  if (!held || by === undefined) return
  if ((await tx.doc(Messages, ROOT_CONVERSATION_ID)).waits?.[id]?.length) return
  if (await concludedOrWorkUnderway(host, tx, id)) return
  const waited = reasons ? ` (it waited on ${reasons})` : ''
  await reportToStarter(
    host,
    tx,
    id,
    by,
    `Nothing of #${id} waits any more${waited}. Its last answer, which reached you as a note:\n\n${held.text}`,
  )
  delete started.held
}

function theUsersOwnInput(entry: EntryRecord | undefined): boolean {
  if (entry?.kind === 'pi.user')
    return typeof (entry.data as { device?: unknown })?.device === 'string'
  if (entry?.kind === 'review.comments') return true
  return MessageEntry.is(entry) && entry.data.from === 'user' && entry.data.re !== undefined
}

/** Whether the answer settles a message from the starter, which is waiting for that answer. */
async function answersTheStarter(tx: Tx, by: ConversationId, inputs: { entry: EntryId }[]) {
  for (const { entry } of inputs) {
    const record = await tx.entry(entry)
    if (MessageEntry.is(record) && record.data.from === by) return true
  }
  return false
}

async function answersTheUserInAConcludedBranch(
  host: ExtensionHost,
  tx: Tx,
  id: ConversationId,
  inputs: { entry: EntryId }[],
): Promise<boolean> {
  if (!(await host.need(ConversationsApi).concludedOnceIn(tx)).has(id)) return false
  for (const { entry } of inputs) if (!theUsersOwnInput(await tx.entry(entry))) return false
  return true
}

export const working = (tx: Tx, id: ConversationId) => busy(tx, id, true)

async function busy(tx: Tx, id: ConversationId, notifies: boolean): Promise<boolean> {
  if (await hasRunQueuedInputOrWakeTask(tx, id, notifies)) return true
  const log = await tx.doc(Messages, ROOT_CONVERSATION_ID)
  if (
    log.messages.some(
      (m) =>
        (m.from === id && isOpen(m)) || (m.to === id && m.re !== undefined && m.state === 'sent'),
    )
  )
    return true
  return hasBusyDescendant(tx, id, notifies)
}
async function hasBusyDescendant(tx: Tx, id: ConversationId, notifies: boolean): Promise<boolean> {
  for (const child of Object.values((await tx.doc(Subagents, id)).agents))
    if (
      (await hasRunQueuedInputOrWakeTask(tx, child.conversationId, notifies)) ||
      (await hasBusyDescendant(tx, child.conversationId, notifies))
    )
      return true
  return false
}

interface Route {
  to: ConversationId
  text: string
  requestId: string
  options: {
    note?: boolean
    report?: boolean
    routed?: EntryId
  }
}

async function outputsPlaced(
  host: ExtensionHost,
  branch: ConversationId,
  starter: ConversationId,
  ctx: Context,
) {
  const placing = ({ input, state }: { input: unknown; state: { status: string } }) => {
    if (state.status === 'terminal') return false
    const { message } = input as { message: Message }
    const { phase, submission } =
      (state as { checkpoint?: { phase?: string; submission?: number } }).checkpoint ?? {}
    return (
      message.from === branch &&
      message.to === starter &&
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
        const { by } = task.input
        const id = runtime.conversationId
        const done = { status: 'running', checkpoint: { phase: 'landed' } } as const
        await runtime.commit(async (tx) => {
          if (answer === undefined) return terminal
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
            // A run that says nothing after its waits ended (woken by the event that ended them) still owes the
            // starter the answer it held.
            const releaseIfSilent = async () => {
              await releaseHeld(host, tx, id)
              return []
            }
            const message = (await tx.entry(answer))?.model?.[0]
            const text =
              message?.role === 'assistant' &&
              message.stopReason !== 'error' &&
              message.stopReason !== 'aborted'
                ? await answerText(tx, id, answer)
                : ''
            if (!text.trim()) return releaseIfSilent()
            const report =
              !(await concludedOrWorkUnderway(host, tx, id)) &&
              !(await answersTheUserInAConcludedBranch(host, tx, id, inputsSettledByThisAnswer))
            const waiting = !!(await tx.doc(Messages, ROOT_CONVERSATION_ID)).waits?.[id]?.length
            const held =
              report &&
              waiting &&
              !DECISIONS.test(text) &&
              !(await answersTheStarter(tx, by, inputsSettledByThisAnswer))
            const started = await tx.doc(Started, id)
            if (held) started.held = { text }
            else delete started.held
            return [
              {
                to: by,
                text,
                requestId: `route:${answer}`,
                options: { note: !report || held, report: report && !held, routed: answer },
              },
            ]
          }
          const routes = await handle()
          return routes.length
            ? { status: 'running', checkpoint: { phase: 'forward', routes } }
            : done
        }, ctx)
      },
      forward: async (task, runtime, ctx) => {
        for (const { to, text, requestId, options } of task.state.checkpoint.routes) {
          if (!text.trim()) continue
          const id = runtime.conversationId
          await send(host, id, { to: `#${to}`, text, reply: false }, ctx, {
            requestId,
            ...options,
            stillReports: async (tx: Tx) => !(await concludedOrWorkUnderway(host, tx, id)),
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
          await outputsPlaced(host, id, task.input.by, ctx)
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
