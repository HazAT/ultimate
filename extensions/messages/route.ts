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
import { Subagents } from '../subagents/api.ts'
import { WorkspacesApi } from '../workspaces/api.ts'
import { Judgements, Messages } from './api.ts'
import type { JudgeState } from './api.ts'
import { judge } from './judge.ts'
import { answerText } from './answer.ts'
import { isOpen } from '../../lib/message-state.shared.ts'
import { terminal } from './log.ts'
import type { Message } from './api.ts'
import type { Judged, Serves } from './refs.ts'
import { MessageEntry, ReplyEntry } from '../entries/api.ts'
import { Standing } from '../subagents/api.ts'
import { send } from './send.ts'
import { ownerOutput, sameOwner, Serving, Started } from './addresses.ts'
import { sendResult } from './delivery.ts'
import { scanNonterminalTasks } from './tasks.ts'

const EXCERPT = { before: 600, input: 500, answer: 1200 }

function inputSource(entry: EntryRecord | undefined): string {
  if (entry?.kind === 'pi.user') return 'user typed in the branch'
  if (entry?.kind === 'voice.utterance') return 'user spoke in the branch'
  if (entry?.kind === 'review.comments') return "user reviewed the branch's diff"
  const data = MessageEntry.is(entry) || ReplyEntry.is(entry) ? entry.data : undefined
  if (data?.from === 'user')
    return data.re !== undefined
      ? "user answered the branch's question card"
      : 'note about the user'
  if (data)
    return `message from ${typeof data.from === 'number' ? `#${data.from}` : 'another project'}`
  return entry?.kind ?? 'input'
}

function textOf(entry: EntryRecord | undefined): string {
  const data = MessageEntry.is(entry) || ReplyEntry.is(entry) ? entry.data : undefined
  if (data) return data.text
  const content = entry?.model?.[0]?.content
  if (typeof content === 'string') return content
  return (content ?? []).flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('')
}

async function branchSaidBefore(tx: Tx, id: ConversationId, before: EntryId) {
  let cursor: Parameters<Tx['scanEntries']>[2]
  do {
    const page = await tx.scanEntries({ conversationId: id, maxEntryId: before }, 64, cursor)
    for (const entry of page.items) {
      const message = entry.model?.[0]
      if (
        message?.role !== 'assistant' ||
        (message.stopReason !== 'stop' && message.stopReason !== 'length')
      )
        continue
      const text = message.content.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('')
      if (text.trim()) return text.slice(-EXCERPT.before)
    }
    cursor = page.next
  } while (cursor !== undefined)
  return ''
}

async function hasRunQueuedInputOrWakeTask(tx: Tx, id: ConversationId) {
  if ((await tx.doc(LiveDoc, id)).run || (await tx.doc(InboxDoc, id)).items.length) return true
  if ((await scanNonterminalTasks(tx, 'ultimate.subagent-reporter', id)).length) return true
  return (await scanNonterminalTasks(tx, 'lineage.notify', id)).some(
    (task) => (task.input as { wake?: unknown }).wake !== false,
  )
}

async function concludedOrWorkUnderway(
  host: ExtensionHost,
  tx: Tx,
  id: ConversationId,
): Promise<boolean> {
  const concludedByLandingOrUser = (await host.need(ConversationsApi).concludedIn(tx)).has(id)
  if (concludedByLandingOrUser) return true
  if (await host.need(WorkspacesApi).landingPending(tx, id)) return true
  return working(tx, id)
}

export async function working(tx: Tx, id: ConversationId): Promise<boolean> {
  if (await hasRunQueuedInputOrWakeTask(tx, id)) return true
  const log = await tx.doc(Messages, ROOT_CONVERSATION_ID)
  if (
    log.messages.some(
      (m) =>
        (m.from === id && isOpen(m)) ||
        (m.to === id && m.re !== undefined && m.state === 'sent' && !m.interim),
    )
  )
    return true
  return hasBusyDescendant(tx, id)
}
async function hasBusyDescendant(tx: Tx, id: ConversationId): Promise<boolean> {
  for (const child of Object.values((await tx.doc(Subagents, id)).agents))
    if (
      (await hasRunQueuedInputOrWakeTask(tx, child.conversationId)) ||
      (await hasBusyDescendant(tx, child.conversationId))
    )
      return true
  return false
}

export async function branchesConcluded(
  host: ExtensionHost,
  tx: Tx,
  branches: ConversationId[],
  by: ConversationId | 'landing' | 'user',
  conclusion: EntryId,
) {
  if (by === 'landing') return
  const starter = (await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate
  if (starter === undefined) return
  const { owners } = await tx.doc(Serving, ROOT_CONVERSATION_ID)
  const { messages } = await tx.doc(Messages, ROOT_CONVERSATION_ID)
  const losses: { request: Serves; source: string }[] = []
  for (const { owner, request, assignedBy, pending } of Object.values(owners)) {
    if (
      owner.kind !== 'branch' ||
      assignedBy >= conclusion ||
      !branches.includes(owner.id) ||
      pending.length > 0
    )
      continue
    const report = messages.findLast(
      (m) => m.from === owner.id && m.to === starter && m.report === true,
    )
    if (!report) {
      losses.push({ request, source: `Branch #${owner.id}` })
      continue
    }
    delete owners[request.message]
    await sendResult(
      host,
      tx,
      starter,
      request,
      `Result of #${owner.id}, which worked on your message ${request.message}:\n\n${report.text}`,
      {},
    )
  }
  await failRequests(host, tx, starter, losses, 'was concluded without reporting to @ultimate')
}

async function failRequests(
  host: ExtensionHost,
  tx: Tx,
  by: ConversationId,
  losses: { request: Serves; source: string }[],
  why: string,
) {
  const { owners } = await tx.doc(Serving, ROOT_CONVERSATION_ID)
  for (const { request, source } of losses) {
    delete owners[request.message]
    await sendResult(
      host,
      tx,
      by,
      request,
      `${source}, which worked on your message ${request.message}, ${why}; no result will come from it.`,
      { failed: true },
    )
  }
}

export async function reported(
  host: ExtensionHost,
  tx: Tx,
  starter: ConversationId,
  inputs: { entry: EntryId; submission: SubmissionId }[],
) {
  const concluded = await host.need(ConversationsApi).concludedIn(tx)
  const outputs: (NonNullable<Awaited<ReturnType<typeof ownerOutput>>> & {
    submission: SubmissionId
  })[] = []
  const answered = new Set(inputs.map((input) => input.entry))
  const early = new Set<number>()
  const { owners } = await tx.doc(Serving, ROOT_CONVERSATION_ID)
  for (const { entry: entryId, submission } of inputs) {
    const entry = await tx.entry(entryId)
    if (MessageEntry.is(entry) && entry.data.reply) early.add(entry.data.id)
    const output = await ownerOutput(host, tx, starter, entry)
    if (output && (output.owner.kind !== 'branch' || concluded.has(output.owner.id)))
      outputs.push({ ...output, submission })
  }
  return Object.values(owners).flatMap<{
    request: Serves
    source?: string
    interim: boolean
  }>(({ request, owner, assignedBy }) => {
    const output = outputs.find(
      (item) => assignedBy < item.submission && sameOwner(item.owner, owner),
    )
    if (output) return [{ request, source: output.source, interim: false }]
    return answered.has(assignedBy) && request.remote && !early.has(request.message)
      ? [{ request, interim: true }]
      : []
  })
}

interface Route {
  to: ConversationId
  text: string
  requestId: string
  options: {
    note?: boolean
    report?: boolean
    judged?: Judged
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
      down?: boolean
      after?: TaskId<null>
    },
    | { phase: 'observe' }
    | { phase: 'answered' }
    | { phase: 'judge'; answer: EntryId; toStarter: Route; state: JudgeState }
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
        const { by, down } = task.input
        const id = runtime.conversationId
        const done = down
          ? terminal
          : ({ status: 'running', checkpoint: { phase: 'landed' } } as const)
        await runtime.commit(async (tx) => {
          if (answer === undefined) return terminal
          const inputs = await Promise.all(
            task.input.inputs.map((submission) => tx.submission(submission)),
          )
          const handle = async (): Promise<
            Route[] | { answer: EntryId; toStarter: Route; state: JudgeState }
          > => {
            const inputsSettledByThisAnswer = inputs.flatMap((input) =>
              input?.type === 'input' && input.status === 'done' && input.answer === answer
                ? [{ entry: input.entry, submission: input.id }]
                : [],
            )
            if (!inputsSettledByThisAnswer.length) return []
            const message = (await tx.entry(answer))?.model?.[0]
            const text =
              message?.role === 'assistant' &&
              message.stopReason !== 'error' &&
              message.stopReason !== 'aborted'
                ? await answerText(tx, id, answer)
                : ''
            if (!text.trim()) return []
            if (down) {
              const askers = await reported(host, tx, by, inputsSettledByThisAnswer)
              const { owners } = await tx.doc(Serving, ROOT_CONVERSATION_ID)
              for (const { request, source, interim } of askers) {
                if (!interim) delete owners[request.message]
                const result = source
                  ? `Result of ${source}, which worked on your message ${request.message}:\n\n${text}`
                  : text
                await sendResult(host, tx, id, request, result, { answer, interim })
              }
              return []
            }

            const entries = await Promise.all(
              inputsSettledByThisAnswer.map(({ entry }) => tx.entry(entry)),
            )
            const report = !(await concludedOrWorkUnderway(host, tx, id))
            const toStarter: Route = {
              to: by,
              text,
              requestId: `route:${answer}`,
              options: { note: !report, report },
            }
            if (!report) return [toStarter]
            const first = Math.min(...inputsSettledByThisAnswer.map(({ entry }) => entry))
            return {
              answer,
              toStarter,
              state: {
                branch_said_before: await branchSaidBefore(tx, id, (first - 1) as EntryId),
                inputs: entries.map((entry) => ({
                  from: inputSource(entry),
                  text: textOf(entry).slice(0, EXCERPT.input),
                })),
                final_answer: text.slice(0, EXCERPT.answer),
              },
            }
          }
          const routes = await handle()
          if (!Array.isArray(routes))
            return { status: 'running', checkpoint: { phase: 'judge', ...routes } }
          return routes.length
            ? { status: 'running', checkpoint: { phase: 'forward', routes } }
            : done
        }, ctx)
      },
      judge: async (task, runtime, ctx) => {
        const { answer, toStarter, state } = task.state.checkpoint
        const id = runtime.conversationId
        let judged = await runtime.memo<Judged>('judged', ctx)
        if (!judged) {
          const askedBeforeACrash = await runtime.memo<true>('asked', ctx)
          if (!askedBeforeACrash) await runtime.memo('asked', true, ctx)
          const verdict = askedBeforeACrash
            ? { error: 'interrupted' }
            : await judge(host, (service, signal) => service.report(state, signal), runtime.signal)
          judged = await runtime.memo<Judged>(
            'judged',
            'p' in verdict ? { answer, report: verdict.p } : { answer, ...verdict },
            ctx,
          )
        }
        const verdict = judged
        await runtime.commit(async (tx) => {
          ;(await tx.doc(Judgements, id)).answers[answer] = verdict
          const report = !('report' in verdict) || verdict.report >= 0.5
          return {
            status: 'running',
            checkpoint: {
              phase: 'forward',
              routes: [
                {
                  ...toStarter,
                  options: { ...toStarter.options, note: !report, report, judged: verdict },
                },
              ],
            },
          }
        }, ctx)
      },
      forward: async (task, runtime, ctx) => {
        for (const { to, text, requestId, options } of task.state.checkpoint.routes) {
          if (!text.trim()) continue
          const id = runtime.conversationId
          await send(host, id, { to: `#${to}`, text, reply: false }, ctx, {
            requestId,
            ...options,
            ...(options.judged
              ? { stillReports: async (tx: Tx) => !(await concludedOrWorkUnderway(host, tx, id)) }
              : {}),
          })
        }
        await runtime.commit(
          () =>
            task.input.down ? terminal : { status: 'running', checkpoint: { phase: 'landed' } },
          ctx,
        )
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
