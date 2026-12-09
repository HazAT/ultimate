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
  JsonObject,
  SubmissionDraft,
  SubmissionId,
  Tx,
} from '@earendil-works/pi-durable'
import { answerText } from './answer.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { ChildFailures, Standing, SubagentsApi } from '../subagents/api.ts'
import { ExternalMessages, Messages } from './api.ts'
import type { Message } from './api.ts'
import type { UiAttribution } from '../../shared/events.ts'
import { imagesOf } from '../../lib/entries.shared.ts'
import { append, terminal } from './log.ts'
import { parentOf, starterOf } from './addresses.ts'
import { MessageEntry } from '../entries/api.ts'
import { asleepUntilSettled, notify, settledSubmission, signalSettled } from '../../lib/settled.ts'

const questionLinkOutsideLog = (message: Pick<Message, 're'>): Pick<Message, 're'> =>
  message.re !== undefined ? { re: message.re } : {}

function retainOneWayAnswer(message: Message | undefined, answer: Message['answer']) {
  if (message && answer !== undefined) message.answer = answer
}

async function writeReplySettlement(
  tx: Tx,
  m: Message,
  conversationId: ConversationId,
  original: Message | undefined,
  settlement: {
    answer?: EntryId
    entry?: EntryId
    stopped: boolean
    reason: string
    error?: string
  },
) {
  const { answer } = settlement
  const model =
    answer === undefined ? undefined : (await tx.entry(AssistantEntry, answer))?.model?.[0]
  const text = answer === undefined ? '' : await answerText(tx, conversationId, answer)
  const failed =
    !text.trim() ||
    model?.role !== 'assistant' ||
    model.stopReason === 'error' ||
    model.stopReason === 'aborted'
  const stopped =
    failed &&
    (settlement.stopped || (model?.role === 'assistant' && model.stopReason === 'aborted'))
  const error = stopped
    ? (settlement.error ?? 'was stopped by the user before it answered')
    : failed
      ? (settlement.error ?? `ended its turn without an answer (${settlement.reason})`)
      : undefined
  const state = stopped ? 'stopped' : failed ? 'failed' : undefined
  if (original) {
    original.state = state ?? 'answered'
    if (answer !== undefined) original.answer = answer
    if (error !== undefined) original.error = error
    if (settlement.entry !== undefined) original.entry = settlement.entry
  }
  await append(tx, {
    from: m.to,
    to: m.from,
    text: error ?? text,
    reply: false,
    re: m.id,
    state: state ?? 'delivered',
    ...(answer ? { answer } : {}),
    ...(error ? { error } : {}),
  })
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
      by?: UiAttribution
      answersReplaced?: number
    },
    { phase: 'deliver'; submission?: SubmissionId } | { phase: 'settled' },
    null
  >({
    name: 'board.delivery',
    version: 1,
    initial: () => ({ phase: 'deliver' }),
    phases: {
      deliver: async (task, runtime, ctx) => {
        const m = task.input.message
        if (typeof m.to !== 'number') throw new Error('Only conversations take a delivery')
        const to = m.to
        await refreshActiveStandingDefinition(to, ctx)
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
            ...(m.device ? { device: m.device } : {}),
            ...(m.login ? { login: m.login } : {}),
            ...(m.zone ? { zone: m.zone } : {}),
          } as JsonObject,
        }

        const fromStarter =
          typeof m.from === 'number' &&
          ((await parentOf(host, m.to, ctx)) === m.from ||
            (await starterOf(host, m.to, ctx)) === m.from)

        const replaced = task.input.answersReplaced
        const answeredQuestionLabel =
          m.from === 'user' && m.re !== undefined
            ? replaced === undefined
              ? `Answer to message ${m.re}:\n`
              : `Answer to message ${m.re}, which your message ${replaced} replaced:\n`
            : ''
        const body = task.input.note
          ? `Note from ${task.input.fromLabel} (one-way update, no answer goes back):\n${m.text}`
          : `Message from ${task.input.fromLabel}${m.from === 'remote' ? " (another project's Ultimate, not the user)" : ''}:\n${answeredQuestionLabel}${m.text}${fromStarter ? `\nYour final answer reaches ${task.input.fromLabel} as your report.` : m.reply ? `\nAnswer here; your answer is sent to ${task.input.fromLabel} automatically. Do not use message to reply.` : m.remote ? `\nOne-way tell: your answer here is not sent back. If ${m.remote.project} needs to hear from you, tell it with tools.tell({ project: ${JSON.stringify(m.remote.project)}, machine: ${JSON.stringify(m.remote.machine)}, text }).` : `\nOne-way message: ${task.input.fromLabel} expects no answer, and your answer here is not sent to it. If it needs to hear from you, message it.`}`
        const markFailed = async (cause: unknown) => {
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
        }
        const external = host.want(ExternalMessages)
        if (external && task.state.checkpoint.submission === undefined) {
          let delivered: Awaited<ReturnType<typeof external.deliver>>
          try {
            delivered = await external.deliver(
              to,
              {
                requestId: `board:${m.id}`,
                from: m.from,
                ...(task.input.by ? { by: task.input.by } : {}),
                ...(m.via ? { via: true } : {}),
                text: body,
                images: replayStableImages.map(({ data, mimeType }) => ({ data, mimeType })),
                entry,
                note: task.input.note,
              },
              ctx,
            )
          } catch (cause) {
            await markFailed(cause)
            return
          }
          if (delivered !== undefined) {
            const placed = delivered
            if (task.input.note) {
              await runtime.commit(async (tx) => {
                const stored = (await tx.doc(Messages, ROOT_CONVERSATION_ID)).messages.find(
                  (item) => item.id === m.id,
                )
                if (stored?.state === 'sent') {
                  stored.state = 'delivered'
                  stored.entry = placed.entry
                }
                return terminal
              }, ctx)
              return
            }
            if (!placed.outcome && !placed.done) {
              await markFailed(new Error('External delivery returned neither a result nor a turn'))
              return
            }
            if (placed.done && !placed.outcome)
              await runtime.commit(async (tx) => {
                const stored = (await tx.doc(Messages, ROOT_CONVERSATION_ID)).messages.find(
                  (item) => item.id === m.id,
                )
                if (stored?.state === 'sent') {
                  stored.state = 'delivered'
                  stored.entry = placed.entry
                }
                return undefined
              }, ctx)
            const outcome = placed.outcome ?? (await awaitWithContext(placed.done!, ctx))
            await runtime.commit(async (tx) => {
              const { messages } = await tx.doc(Messages, ROOT_CONVERSATION_ID)
              const original = messages.find((item) => item.id === m.id)
              if (original?.state === 'sent') {
                original.state = 'delivered'
                original.entry = placed.entry
              }
              if (!m.reply) {
                retainOneWayAnswer(original, outcome.answer)
                return terminal
              }
              if (original?.state === 'answered') return terminal
              await writeReplySettlement(tx, m, to, original, {
                answer: outcome.answer,
                entry: placed.entry,
                stopped: outcome.stopReason === 'cancelled' || outcome.stopReason === 'interrupted',
                reason: outcome.stopReason,
                ...(outcome.error ? { error: outcome.error } : {}),
              })
              return terminal
            }, ctx)
            return
          }
        }
        const content = replayStableImages.length
          ? [{ type: 'text' as const, text: body }, ...replayStableImages]
          : body
        const deduplicatedPlacementRequestId = `board:${m.id}`
        const branch = typeof m.from === 'number' ? m.from : undefined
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
            if (draft.type !== 'input' || !m.report || branch === undefined)
              return recipient.submit(draft, ctx)
            await runtime.commit(async (tx) => {
              submission = await recipient.admit(tx, draft)
              return { status: 'running', checkpoint: { phase: 'deliver', submission } }
            }, ctx)
          }
          return host.harness().submission(submission!, ctx)
        }
        const receipt = await place().catch(async (cause: unknown) => {
          await markFailed(cause)
          return undefined
        })
        if (!receipt) return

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
              placement.status !== 'unanswered'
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
        const oldRequester =
          m.reply && m.remote && typeof m.to === 'number'
            ? await runtime.conversation(m.to, ctx)
            : undefined
        await runtime.commit(async (tx) => {
          const { messages } = await tx.doc(Messages, ROOT_CONVERSATION_ID)
          const original = messages.find((item) => item.id === m.id)
          if (!m.reply) {
            retainOneWayAnswer(original, answer)
            return terminal
          }
          if (m.remote) {
            retainOneWayAnswer(original, answer)
            if (original) {
              original.state = 'failed'
              original.error = 'Ultimate became one-way before this answer went back'
            }
            await oldRequester?.admit(tx, {
              type: 'write',
              requestId: `board-one-way:${m.id}`,
              entry: {
                kind: 'board.one-way',
                model: [
                  {
                    role: 'user',
                    content: `Your answer to ${task.input.fromLabel}'s message ${m.id} was not sent back: tells are one-way now. If it still needs the answer, tell it with tools.tell({ project: ${JSON.stringify(m.remote.project)}, machine: ${JSON.stringify(m.remote.machine)}, text }).`,
                    timestamp: Date.now(),
                  },
                ],
              },
            })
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
          await writeReplySettlement(tx, m, settled.conversationId, original, {
            answer,
            ...('entry' in settled && settled.entry !== undefined ? { entry: settled.entry } : {}),
            stopped: settled.status === 'unanswered' && settled.reason === 'aborted',
            reason: settled.status === 'unanswered' ? settled.reason : settled.status,
          })
          return terminal
        }, ctx)
      },
    },
    abort: (_task, runtime, ctx) =>
      runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), ctx),
  })
}
