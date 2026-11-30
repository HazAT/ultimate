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
import { ASK } from './ask.shared.ts'
import { isOpen } from '../../lib/message-state.shared.ts'
import { terminal } from './log.ts'
import type { Message } from './api.ts'
import type { DeliveredMessage, Judged, Serves } from './refs.ts'
import { FiredEntry, FinishedEntry, MessageEntry, ReplyEntry } from '../entries/api.ts'
import { LanderReportEntry } from '../workspaces/api.ts'
import { Standing } from '../subagents/api.ts'
import { send } from './send.ts'
import { branchesAwaitingRemoteReply } from './remote.ts'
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

const toolsThatOnlyTalkToConversations = new Set(['message', ASK, 'note', 'notify'])

async function runCalledAWorkingTool(tx: Tx, id: ConversationId, first: EntryId, answer: EntryId) {
  let cursor: Parameters<Tx['scanEntries']>[2]
  do {
    const page = await tx.scanEntries(
      { conversationId: id, minEntryId: first, maxEntryId: answer },
      64,
      cursor,
    )
    for (const entry of page.items)
      for (const message of entry.model ?? [])
        if (
          message.role === 'assistant' &&
          message.content.some(
            (part) => part.type === 'toolCall' && !toolsThatOnlyTalkToConversations.has(part.name),
          )
        )
          return true
    cursor = page.next
  } while (cursor !== undefined)
  return false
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
  const losses = Object.values(owners).flatMap(({ owner, request, assignedBy, pending }) => {
    if (
      owner.kind !== 'branch' ||
      assignedBy >= conclusion ||
      !branches.includes(owner.id) ||
      pending.length > 0
    )
      return []
    if (messages.some((m) => m.from === owner.id && m.to === starter && m.report === true)) {
      delete owners[request.message]
      return []
    }
    return [{ request, source: `Branch #${owner.id}` }]
  })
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
  const log = await tx.doc(Messages, ROOT_CONVERSATION_ID)
  const newestAnsweredBranchMessage = new Map<ConversationId, number>()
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
    if (FiredEntry.is(entry) || FinishedEntry.is(entry)) {
      for (const branch of entry.data.branches ?? []) {
        const branchSpokeLast =
          log.messages.findLast((m) => m.from === branch && m.to === starter)?.id ?? 0
        newestAnsweredBranchMessage.set(
          branch,
          Math.max(newestAnsweredBranchMessage.get(branch) ?? 0, branchSpokeLast),
        )
      }
      continue
    }
    if (LanderReportEntry.is(entry)) {
      if (output?.owner.kind !== 'branch') continue
      const branch = output.owner.id
      const last = log.messages.findLast((m) => m.from === branch && m.to === starter)?.id ?? 0
      newestAnsweredBranchMessage.set(
        branch,
        Math.max(newestAnsweredBranchMessage.get(branch) ?? 0, last),
      )
      continue
    }
    const data: Partial<DeliveredMessage> | undefined =
      MessageEntry.is(entry) || ReplyEntry.is(entry) ? entry.data : undefined
    if (!ReplyEntry.is(entry) && !(MessageEntry.is(entry) && data?.reply === false)) continue
    if (ReplyEntry.is(entry) && data?.from === 'remote' && data.remote && !data.interim) {
      for (const branch of await branchesAwaitingRemoteReply(tx, data.remote.key))
        newestAnsweredBranchMessage.set(
          branch,
          Math.max(
            newestAnsweredBranchMessage.get(branch) ?? 0,
            log.messages.findLast((m) => m.from === branch && m.to === starter)?.id ?? 0,
          ),
        )
      continue
    }
    if (typeof data?.from !== 'number' || data.echo === true) continue
    const from = data.from
    if ((await tx.doc(Started, from)).by !== starter) continue
    newestAnsweredBranchMessage.set(
      from,
      Math.max(newestAnsweredBranchMessage.get(from) ?? 0, data.id ?? 0),
    )
  }
  const askers = Object.values(owners).flatMap<{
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
  const localHandOns = new Set(
    Object.values(owners).flatMap(({ request, assignedBy }) =>
      typeof request.from === 'number' && answered.has(assignedBy) ? [request.from] : [],
    ),
  )
  const branches: ConversationId[] = []
  for (const [branch, since] of newestAnsweredBranchMessage)
    if (
      !concluded.has(branch) &&
      !localHandOns.has(branch) &&
      !askers.some((a) => a.request.from === branch) &&
      !log.messages.some((m) => m.from === starter && m.to === branch && m.id > since)
    )
      branches.push(branch)
  return { branches, askers }
}

export async function inputsFrom(
  host: ExtensionHost,
  tx: Tx,
  id: ConversationId,
  to: ConversationId,
) {
  const inputs: { entry: EntryId; submission: SubmissionId }[] = []
  let alone = true
  let asked = false
  for (const submission of (await tx.doc(LiveDoc, id)).run?.inputs ?? []) {
    const record = await tx.submission(submission)
    const entry =
      record?.type === 'input' && record.entry !== undefined
        ? await tx.entry(record.entry)
        : undefined
    const data: { from?: unknown; reply?: boolean } | undefined =
      MessageEntry.is(entry) || ReplyEntry.is(entry) ? entry.data : undefined
    if (entry && data?.from === to) inputs.push({ entry: entry.id, submission })
    else alone = false
    if (MessageEntry.is(entry) && data?.reply === true) asked = true
  }
  const standing = (await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate === id
  alone &&= inputs.length > 0
  return {
    alone: !standing || alone,
    ends:
      standing &&
      alone &&
      !asked &&
      (await tx.doc(Started, to)).by === id &&
      (await reported(host, tx, id, inputs)).askers.length === 0,
  }
}

interface Route {
  to: ConversationId
  text: string
  requestId: string
  options: {
    note?: boolean
    report?: boolean
    echo?: boolean
    routed?: EntryId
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
    if (message.from === starter && message.to === branch) return message.reply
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
              const { branches, askers } = await reported(host, tx, by, inputsSettledByThisAnswer)
              const together =
                branches.length > 1
                  ? `(This answers ${branches.map((b) => `#${b}`).join(' and ')} together.)\n\n`
                  : ''
              const { owners } = await tx.doc(Serving, ROOT_CONVERSATION_ID)
              for (const { request, source, interim } of askers) {
                if (!interim) delete owners[request.message]
                const result = source
                  ? `Result of ${source}, which worked on your message ${request.message}:\n\n${text}`
                  : text
                await sendResult(host, tx, id, request, result, { answer, interim })
              }
              return branches.map((to) => ({
                to,
                text: together + text,
                requestId: `route:${answer}:${to}`,
                options: { routed: answer },
              }))
            }

            let everyInputReturnsToAnotherAsker = true

            let answersOnlyRoutedInputs = true
            const log = await tx.doc(Messages, ROOT_CONVERSATION_ID)
            const entries = await Promise.all(
              inputsSettledByThisAnswer.map(({ entry }) => tx.entry(entry)),
            )
            for (const entry of entries) {
              const data: Partial<DeliveredMessage> | undefined =
                MessageEntry.is(entry) || ReplyEntry.is(entry) ? entry.data : undefined
              const repliedByMessageMidRun =
                data?.id !== undefined &&
                log.messages.some(
                  (m) => m.from === id && m.to === by && m.re === data.id && m.answer === undefined,
                )
              const asked =
                MessageEntry.is(entry) &&
                data?.reply === true &&
                data.from !== 'user' &&
                !repliedByMessageMidRun
              if (asked && data?.from === by) return []
              if (!asked) everyInputReturnsToAnotherAsker = false
              if (data?.routed !== true) answersOnlyRoutedInputs = false
            }

            const first = Math.min(...inputsSettledByThisAnswer.map(({ entry }) => entry))
            const echo =
              answersOnlyRoutedInputs &&
              !(await runCalledAWorkingTool(tx, id, first as EntryId, answer))
            const report = !echo && !(await concludedOrWorkUnderway(host, tx, id))
            const routeToStarter = (body: string, options: Route['options']) => [
              {
                to: by,
                text: body,
                requestId: `route:${answer}`,
                options: { note: !report, report, ...options },
              },
            ]
            if (everyInputReturnsToAnotherAsker) {
              if (!report) return []

              const promoteLastNote = (last: Message | undefined) => {
                if (
                  last?.from !== id ||
                  last.reply ||
                  last.report ||
                  last.re !== undefined ||
                  (last.judged && 'report' in last.judged && last.judged.report < 0.5)
                )
                  return []
                return routeToStarter(last.text, last.judged ? { judged: last.judged } : {})
              }
              const last = log.messages.findLast(
                (m) => (m.from === id && m.to === by) || (m.from === by && m.to === id),
              )
              return promoteLastNote(last)
            }
            const [toStarter] = routeToStarter(text, { echo })
            if (!report) return [toStarter]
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
