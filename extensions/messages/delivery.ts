import type { Context } from '@earendil-works/chord/context'
import { awaitWithContext } from '@earendil-works/chord/context'
import {
  AssistantEntry,
  InboxDoc,
  defineTask,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import type {
  ConversationId,
  EntryId,
  SubmissionDraft,
  SubmissionId,
  SubmissionRecord,
  Tx,
} from '@earendil-works/pi-durable'
import { answerText } from './answer.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { ChildFailures, Standing, Subagents, SubagentsApi } from '../subagents/api.ts'
import {
  childOf,
  lastWordsOfRun,
  subagentAnswer,
  subagentReport,
  taken,
  treeConcluded,
} from './children.ts'
import { ConversationsApi } from '../conversations/api.ts'
import { Messages } from './api.ts'
import type { Message } from './api.ts'
import { imagesOf } from '../../lib/entries.shared.ts'
import { append, ConversationRequestReceipts, terminal } from './log.ts'
import { parentOf, starterOf } from './addresses.ts'
import { MessageEntry } from '../entries/api.ts'
import { asleepUntilSettled, notify, settledSubmission, signalSettled } from '../../lib/settled.ts'

const questionLinkOutsideLog = (message: Pick<Message, 're'>): Pick<Message, 're'> =>
  message.re !== undefined ? { re: message.re } : {}

function retainOneWayAnswer(message: Message | undefined, answer: Message['answer']) {
  if (message && answer !== undefined) message.answer = answer
}

export function delivery(host: ExtensionHost) {
  const refreshActiveStandingDefinition = async (id: number, ctx: Context) => {
    const index = await host.harness().snapshot(Standing, ROOT_CONVERSATION_ID, ctx)
    const name = Object.keys(index ?? {}).find((candidate) => index![candidate] === id)
    if (name === undefined) return
    const service = host.need(SubagentsApi)

    const standingDefinitionStillExists = (await service.residents(ctx)).some(
      (agent) => agent.name === name,
    )
    if (standingDefinitionStillExists) await service.standing(name, ctx)
  }
  return defineTask<
    {
      message: Message
      steer: boolean
      note: boolean
      fromLabel: string
      toLabel: string
      answersReplaced?: number
    },
    { phase: 'deliver'; submission?: SubmissionId; to?: ConversationId } | { phase: 'settled' },
    null
  >({
    name: 'board.delivery',
    version: 1,
    initial: () => ({ phase: 'deliver' }),
    phases: {
      deliver: async (task, runtime, ctx) => {
        const m: Message = {
          ...task.input.message,
          to: task.state.checkpoint.to ?? task.input.message.to,
        }
        if (typeof m.to !== 'number') throw new Error('Only conversations take a delivery')
        await refreshActiveStandingDefinition(m.to, ctx)
        const recipient = await host.harness().conversation(m.to, ctx)
        if (!recipient) throw new Error(`Unknown conversation #${m.to}`)

        const replayStableImages = m.images
          ? imagesOf(await host.harness().commit((tx) => tx.entry(m.images!.entry), ctx))
          : []
        const entry = {
          kind: MessageEntry.kind,
          data: {
            id: m.id,
            from: m.from,
            text: m.text,
            reply: m.reply,
            ...questionLinkOutsideLog(m),
            delivery: task.input.note ? 'note' : task.input.steer ? 'steer' : 'followUp',
            ...(replayStableImages.length ? { images: replayStableImages.length } : {}),
            ...(m.remote ? { remote: m.remote } : {}),
            ...(m.response ? { response: m.response } : {}),
            ...(m.dismissed ? { dismissed: m.dismissed } : {}),
            ...(m.via ? { via: m.via } : {}),
            ...(m.device ? { device: m.device } : {}),
            ...(m.login ? { login: m.login } : {}),
            ...(m.zone ? { zone: m.zone } : {}),
            ...(m.report && m.routed !== undefined ? { routed: m.routed } : {}),
          },
        }

        const starter = await starterOf(host, m.to, ctx)
        const fromStarter =
          typeof m.from === 'number' &&
          ((await parentOf(host, m.to, ctx)) === m.from || starter === m.from)

        const replaced = task.input.answersReplaced
        const answeredQuestionLabel =
          m.from === 'user' && m.re !== undefined
            ? replaced === undefined
              ? `Answer to message ${m.re}:\n`
              : `Answer to message ${m.re}, which your message ${replaced} replaced:\n`
            : ''
        const reportingChild =
          m.report && typeof m.from === 'number' && (await parentOf(host, m.from, ctx)) === m.to
            ? (await host.harness().snapshot(Subagents, m.to, ctx))?.agents[String(m.from)]
            : undefined
        const footer = fromStarter
          ? `Your final answer reaches ${task.input.fromLabel} as your report.`
          : m.from === 'user' && m.reply && starter !== undefined
            ? `Answer here; the user reads your answer and it is also sent to #${starter} automatically (waking it once nothing is under way; otherwise as a note). Do not call message to repeat it.`
            : m.reply
              ? `Answer here; your answer is sent to ${task.input.fromLabel} automatically. Do not use message to reply.`
              : m.remote
                ? `One-way message: your answer here is not sent back. If ${m.remote.project} needs to hear from you, message it with message {to: ${JSON.stringify(`project:${m.remote.project}`)}, machine: ${JSON.stringify(m.remote.machine)}, text}.`
                : `One-way message: ${task.input.fromLabel} expects no answer, and your answer here is not sent to it. If it needs to hear from you, message it.`
        const body = reportingChild
          ? subagentReport(reportingChild.conversationId, reportingChild.agent, m.text)
          : task.input.note
            ? `Note from ${task.input.fromLabel} (one-way update, no answer goes back):\n${m.text}`
            : `Message from ${task.input.fromLabel}${m.from === 'remote' ? " (another project's Ultimate, not the user)" : ''}:\n${answeredQuestionLabel}${m.text}\n${footer}`
        const content = replayStableImages.length
          ? [{ type: 'text' as const, text: body }, ...replayStableImages]
          : body
        const branch = typeof m.from === 'number' ? m.from : undefined
        const deduplicatedPlacementRequestId = `board:${m.id}`
        const draft: SubmissionDraft = task.input.note
          ? {
              type: 'write',
              requestId: deduplicatedPlacementRequestId,
              entry: { ...entry, model: [{ role: 'user', content, timestamp: Date.now() }] },
            }
          : {
              type: 'input',
              requestId: deduplicatedPlacementRequestId,
              whenBusy: task.input.steer ? 'steer' : 'followUp',
              entry,
              content,
              notify: notify(task.id),
            }
        const place = async () => {
          let submission = task.state.checkpoint.submission
          if (submission === undefined) {
            if (draft.type !== 'input') return recipient.submit(draft, ctx)
            const admitted = await runtime.commit(async (tx) => {
              const owner = await host.need(ConversationsApi).ownerIn(tx, recipient.id)
              const stored = (await tx.doc(Messages, ROOT_CONVERSATION_ID)).messages.find(
                (item) => item.id === m.id,
              )
              if (owner !== recipient.id) {
                if (stored) stored.to = owner
                return { status: 'running', checkpoint: { phase: 'deliver', to: owner } }
              }
              if (
                m.report &&
                branch !== undefined &&
                m.routed !== undefined &&
                taken((await childOf(tx, branch))?.seen, m.routed)
              ) {
                if (stored?.state === 'sent') stored.state = 'delivered'
                return terminal
              }
              submission = await recipient.admit(tx, draft)
              return {
                status: 'running',
                checkpoint: {
                  phase: 'deliver' as const,
                  submission,
                  ...(task.state.checkpoint.to ? { to: task.state.checkpoint.to } : {}),
                },
              }
            }, ctx)
            if (submission === undefined) return admitted
          }
          return host.harness().submission(submission, ctx)
        }
        const placed = await place().catch(async (cause: unknown) => {
          if (runtime.signal.aborted) throw cause
          const error = `Not delivered to ${task.input.toLabel}: ${cause instanceof Error ? cause.message : String(cause)}`
          await runtime.commit(async (tx) => {
            const stored = (await tx.doc(Messages, ROOT_CONVERSATION_ID)).messages.find(
              (item) => item.id === m.id,
            )
            if (stored) {
              stored.state = 'failed'
              stored.error = error
            }
            return terminal
          }, ctx)
          return undefined
        })
        if (!placed || !('id' in placed)) return
        const receipt = placed

        const inbox = await runtime.watchDoc(InboxDoc, recipient.id, ctx)
        if (inbox) {
          let wake!: () => void
          const leftDurableQueue = new Promise<void>((done) => {
            wake = done
          })
          const inspect = (value: typeof inbox.value) => {
            if (!value?.items.some((item) => item.id === receipt.id)) wake()
          }
          inbox.start(async (call) => {
            if (call.kind === 'value') inspect(call.value)
          })
          try {
            inspect(inbox.value)
            await awaitWithContext(leftDurableQueue, ctx)
          } finally {
            await inbox.stop()
          }
        }
        const placement = await receipt.status(ctx)
        const notified = placement.notify?.taskId === task.id
        await runtime.commit(async (tx) => {
          const stored = (await tx.doc(Messages, ROOT_CONVERSATION_ID)).messages.find(
            (item) => item.id === m.id,
          )

          const notAlreadyAnswered = stored?.state === 'sent'
          if (notAlreadyAnswered) {
            stored.state =
              placement.status !== 'unanswered' || placement.reason === 'subagent-taken-by-parent'
                ? 'delivered'
                : placement.reason === 'aborted'
                  ? 'stopped'
                  : 'failed'
            if ('entry' in placement && placement.entry !== undefined)
              stored.entry = placement.entry
          }
          if (task.input.note) return terminal
          return notified ? asleepUntilSettled({ phase: 'settled' as const }) : undefined
        }, ctx)
        if (task.input.note || notified) return
        const admittedBeforeNotify = await receipt.wait(ctx)
        await runtime.commit(async (tx) => {
          await signalSettled(tx, task.id, admittedBeforeNotify)
          return asleepUntilSettled({ phase: 'settled' as const })
        }, ctx)
      },
      settled: async (task, runtime, ctx) => {
        const m = task.input.message
        const settled = await settledSubmission(runtime, ctx)
        const answer =
          settled.status === 'done' && settled.type === 'input' ? settled.answer : undefined
        await runtime.commit(async (tx) => {
          const { messages } = await tx.doc(Messages, ROOT_CONVERSATION_ID)
          const original = messages.find((item) => item.id === m.id)
          if (typeof m.to === 'number' && m.from === (await childOf(tx, m.to))?.parent)
            await reportChild(host, tx, m.to, { input: settled })
          if (!m.reply || m.remote) {
            retainOneWayAnswer(original, answer)
            if (m.reply && original) {
              original.state = 'failed'
              original.error = 'Ultimate became one-way before this answer went back'
            }
            return terminal
          }
          if (original?.state === 'answered') return terminal
          const watchdogTakesTheUsersFailedRun =
            m.from === 'user' &&
            settled.status === 'unanswered' &&
            host.want(ChildFailures)?.holds(settled.reason) === true
          if (watchdogTakesTheUsersFailedRun) {
            if (original) {
              original.state = 'answered'
              if (settled.entry !== undefined) original.entry = settled.entry
            }
            return terminal
          }
          const model =
            answer === undefined ? undefined : (await tx.entry(AssistantEntry, answer))?.model?.[0]
          const text =
            answer === undefined ? '' : await answerText(tx, settled.conversationId, answer)
          const failed =
            !text.trim() ||
            model?.role !== 'assistant' ||
            model.stopReason === 'error' ||
            model.stopReason === 'aborted'

          const stopped =
            failed &&
            ((settled.status === 'unanswered' && settled.reason === 'aborted') ||
              (model?.role === 'assistant' && model.stopReason === 'aborted'))
          const error = stopped
            ? 'was stopped by the user before it answered'
            : failed
              ? `ended its turn without an answer (${settled.status === 'unanswered' ? settled.reason : settled.status})`
              : undefined
          const state = stopped ? 'stopped' : failed ? 'failed' : undefined
          if (original) {
            original.state = state ?? 'answered'
            if (answer !== undefined) original.answer = answer
            if (error !== undefined) original.error = error
            if ('entry' in settled && settled.entry !== undefined) original.entry = settled.entry
          }
          await append(tx, {
            from: settled.conversationId,
            to: m.from,
            text: error ?? text,
            reply: false,
            re: m.id,
            state: state ?? 'delivered',
            ...(answer ? { answer } : {}),
            ...(error ? { error } : {}),
          })
          return terminal
        }, ctx)
      },
    },
    abort: (_task, runtime, ctx) =>
      runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), ctx),
  })
}

export const routeRequest = (answer: EntryId) => `route:${answer}`
const failedRequest = (input: EntryId) => `failed:${input}`

export async function reportChild(
  host: ExtensionHost,
  tx: Tx,
  child: ConversationId,
  settled: { input: SubmissionRecord } | { error: string; key: string },
) {
  const of = await childOf(tx, child)
  if (!of || (await treeConcluded(host, tx, child))) return
  let text: string
  let routed: EntryId | undefined
  let request: string
  if ('error' in settled) {
    text = `Failed: ${settled.error}`
    request = settled.key
  } else {
    const { input } = settled
    if (input.type !== 'input' || input.entry === undefined) return
    if (input.status === 'done') {
      routed = input.answer
      request = routeRequest(input.answer)
      const message = (await tx.entry(input.answer))?.model?.[0]
      text = subagentAnswer(message?.role === 'assistant' ? message : undefined)
    } else if (input.status === 'unanswered') {
      if (host.want(ChildFailures)?.holds(input.reason)) return
      routed = input.entry
      request = failedRequest(input.entry)
      const stopped = input.reason === 'aborted'
      const said = stopped ? await lastWordsOfRun(tx, { ...input, entry: input.entry }) : undefined
      text = `Failed: ${stopped ? 'stopped by the user before it answered' : typeof input.detail === 'string' ? `${input.reason}: ${input.detail}` : input.reason}${said === undefined ? '' : `\n\nIts last message:\n${said}`}`
    } else return
    if (taken(of.seen, routed)) return
  }
  const receipts = await tx.doc(ConversationRequestReceipts, child)
  if (receipts.ids[request] !== undefined) return
  const message = await append(tx, {
    from: child,
    to: of.parent,
    text,
    reply: false,
    state: 'sent',
    report: true,
    ...(routed === undefined ? {} : { routed }),
  })
  receipts.ids[request] = message.id
  await tx.createTask(
    delivery(host),
    {
      message,
      steer: true,
      note: false,
      fromLabel: `#${child}`,
      toLabel: `#${of.parent}`,
    },
    { conversationId: ROOT_CONVERSATION_ID, ownership: { kind: 'conversation' }, background: true },
  )
}
