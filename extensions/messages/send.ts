import type { ConversationId, EntryId, TaskId, Tx } from '@earendil-works/pi-durable'
import type { Context } from '@earendil-works/chord/context'
import { defineDoc, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import { Standing } from '../subagents/api.ts'
import { AskedCalls, Messages, MessageSent } from './api.ts'
import type { Message, Question } from './api.ts'
import type { Via } from './refs.ts'
import { checkQuestions, gist, numberList, openQuestion, stillOpen } from './questions.ts'
import { settledMeanwhile } from '../../lib/question-cards.shared.ts'
import { answerable, isOwed, replacedBy } from '../../lib/message-state.shared.ts'
import { UserInputEvent, writerOf } from '../../shared/events.ts'
import type { Device } from '../../shared/events.ts'
import { resolveImages } from '../../lib/images.ts'
import type { ImagesRef } from '../../lib/images.ts'
import { append } from './log.ts'
import { parentOf, resolveRecipient, senderName, starterOf } from './addresses.ts'
import { delivery } from './delivery.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'

const AtomicallyCommittedCallReceipts = defineDoc<{ ids: Record<string, number> }>({
  kind: 'board.sent-calls',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'task',
  initial: () => ({ ids: {} }),
})

const ConversationRequestReceipts = defineDoc<{ ids: Record<string, number> }>({
  kind: 'board.requests',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ ids: {} }),
})

export async function receiptOf(
  host: ExtensionHost,
  call: { taskId: TaskId; callId: string },
  ctx: Context,
) {
  return (await host.harness().snapshot(AtomicallyCommittedCallReceipts, call.taskId, ctx))?.ids[
    call.callId
  ]
}

const answerSummary = (text: string) => {
  const lines = text.split('\n').filter((line) => line.trim())
  const picks = lines.flatMap((line) => /^(\d+[a-z,]*)[.:]/.exec(line)?.[1] ?? [])
  return picks.length ? picks.join(' ') : (lines[0] ?? '')
}

export async function send(
  host: ExtensionHost,
  from: ConversationId | 'user',
  input: {
    to: string
    text: string
    reply?: boolean
    steer?: boolean
    re?: number
    images?: ImagesRef
    dismiss?: boolean
    questions?: Question[]
  },
  ctx: Context,
  options: {
    taskId?: TaskId
    callId?: string
    requestId?: string
    answerId?: number
    note?: boolean
    device?: Device
    via?: Via
    settles?: string[]
    covers?: readonly string[]
    report?: boolean
    routed?: EntryId
    stillReports?: (tx: Tx) => Promise<boolean>
  } = {},
) {
  const { taskId, callId, requestId, answerId, device, via } = options
  if (requestId !== undefined && from !== 'user') {
    const sent = await host.harness().snapshot(ConversationRequestReceipts, from, ctx)
    if (sent?.ids[requestId] !== undefined) return sent.ids[requestId]
  }
  if (taskId !== undefined) {
    const sent = await host.harness().snapshot(AtomicallyCommittedCallReceipts, taskId, ctx)
    if (callId !== undefined && sent?.ids[callId] !== undefined) return sent.ids[callId]
  }
  const standing = await host.harness().snapshot(Standing, ROOT_CONVERSATION_ID, ctx)
  const primaryId = standing?.ultimate

  const parent = from === 'user' ? undefined : await parentOf(host, from, ctx)
  const starter = parent ?? (await starterOf(host, from, ctx))
  if (input.to === 'user' && parent !== undefined)
    throw new Error(
      `A subagent answers the conversation that started it: give your final answer, or message #${parent}.`,
    )
  if (!input.text.trim()) throw new Error('Message text must not be empty')
  if (input.questions !== undefined && (input.to !== 'user' || input.reply === false))
    throw new Error('questions go only with a reply-expected message to the user')
  const questions = input.questions === undefined ? undefined : checkQuestions(input.questions)
  if (parent !== undefined && input.to.replace(/^#/, '') !== String(parent))
    throw new Error(
      `Subagents report to the conversation that started them: message only #${parent}. Your final answer reaches it anyway.`,
    )
  const to = await resolveRecipient(host, input.to, from, ctx)
  const toOwnSubagent =
    from !== 'user' && typeof to === 'number' && (await parentOf(host, to, ctx)) === from
  if (input.reply === true && from !== 'user' && to !== 'user')
    throw new Error(
      'message is one-way, so leave out reply: true: send your message and end your turn. A conversation you started answers with its report; any other agent answers, if it does, with a message of its own. A child that needs a decision puts the question in its final answer.',
    )
  const steer =
    input.steer ??
    (answerId !== undefined || (from !== 'user' && (from === primaryId || toOwnSubagent)))
  const fromLabel = via
    ? `user (settled for them by @ultimate, from what they said in its chat)`
    : await senderName(host, from, ctx)
  const toLabel = await senderName(host, to, ctx)
  const branchStarter = from === 'user' ? await starterOf(host, to, ctx) : starter
  const watcherId =
    branchStarter !== undefined && Object.values(standing ?? {}).includes(branchStarter)
      ? branchStarter
      : primaryId
  const watcher =
    watcherId === undefined ? undefined : await host.harness().conversation(watcherId, ctx)
  return host.harness().commit(async (tx) => {
    const receipt =
      taskId === undefined ? undefined : await tx.doc(AtomicallyCommittedCallReceipts, taskId)
    const requests =
      requestId === undefined || from === 'user'
        ? undefined
        : await tx.doc(ConversationRequestReceipts, from)
    if (requestId !== undefined && requests?.ids[requestId] !== undefined)
      return requests.ids[requestId]
    if (callId !== undefined && receipt?.ids[callId] !== undefined) return receipt.ids[callId]
    const stillTakes = (m: Message) => (input.dismiss ? openQuestion(m) : answerable(m))
    let answersReplaced: number | undefined
    let leftOpen: string | undefined
    if (answerId !== undefined) {
      const original = (await tx.doc(Messages, ROOT_CONVERSATION_ID)).messages.find(
        (m) => m.id === answerId,
      )
      if (!original || !stillTakes(original)) throw new Error('These questions are no longer open')
      const late = options.covers?.filter((number) => original.settled?.includes(number)) ?? []
      if (late.length) throw new Error(settledMeanwhile(late))
      answersReplaced = replacedBy(original)
    }
    let images: Message['images']
    if (input.images !== undefined) {
      if (from === 'user')
        throw new Error('your images go along with what you submit, not with a message')
      images = await resolveImages(tx, from, input.images)
    }

    if (from === 'user' && input.re !== undefined)
      for (const m of (await tx.doc(Messages, ROOT_CONVERSATION_ID)).messages)
        if (m.id === input.re && stillTakes(m)) {
          const { settles } = options
          const open = settles && stillOpen(m, settles)
          if (settles && open?.length) {
            m.settled = [...(m.settled ?? []), ...settles]
            leftOpen = numberList(open)
          } else m.state = input.dismiss ? 'dismissed' : 'answered'
        }
    let re = input.re
    if (from !== 'user' && to === 'user') {
      const owedToUser = (await tx.doc(Messages, ROOT_CONVERSATION_ID)).messages.find(
        (m) => m.to === from && m.from === 'user' && isOwed(m),
      )
      if (owedToUser) {
        owedToUser.state = 'answered'
        re = owedToUser.id
      }
    }
    let { report, note } = options
    if (report && options.stillReports && !(await options.stillReports(tx))) {
      report = false
      note = true
    }
    const message = await append(tx, {
      from,
      to,
      text: input.text,
      reply: input.reply === true || ((from === 'user' || to === 'user') && input.reply !== false),
      state: to === 'user' ? 'delivered' : 'sent',
      ...(re === undefined ? {} : { re }),
      ...(callId === undefined ? {} : { call: callId }),
      ...(images ? { images } : {}),
      ...(questions ? { questions } : {}),
      ...(report ? { report: true as const } : {}),
      ...(options.routed === undefined ? {} : { routed: options.routed }),
      ...(via ? { via } : {}),
      ...(from === 'user' && !via && device ? writerOf(device) : {}),
    })
    if (to === 'user' && message.reply && typeof from === 'number' && callId !== undefined)
      (await tx.doc(AskedCalls, from)).calls.push(callId)
    const askerKeepsOneCard =
      to === 'user' &&
      message.reply &&
      typeof from === 'number' &&
      !Object.values(standing ?? {}).includes(from)
    if (askerKeepsOneCard)
      for (const m of (await tx.doc(Messages, ROOT_CONVERSATION_ID)).messages)
        if (m.from === from && m.id !== message.id && openQuestion(m)) {
          m.state = 'dismissed'
          m.closed = { replacedBy: message.id }
        }
    if (watcherId !== undefined) {
      const asked = to === 'user' && message.reply && from !== watcherId && typeof from === 'number'
      const answered =
        from === 'user' &&
        answerId !== undefined &&
        leftOpen === undefined &&
        typeof to === 'number' &&
        to !== watcherId
      const notification = asked
        ? {
            kind: 'board.asked' as const,
            data: {
              message: message.id,
              from,
              ...(callId === undefined ? {} : { call: callId }),
              summary: questions?.length
                ? `asks you ${questions.length} question${questions.length === 1 ? '' : 's'} · ${questions[0].text}`
                : `asks you · ${input.text.split('\n')[0]}`,
            },
            content: `#${from} asked the user (message ${message.id}): ${gist(message)}. The user answers there; their answer reaches you as a note.`,
          }
        : answered
          ? {
              kind: 'board.answered' as const,
              data: {
                message: answerId,
                from: to,
                ...(via ? { via } : {}),
                ...(input.dismiss
                  ? { dismissed: true }
                  : {
                      summary: answerSummary(input.text),
                    }),
              },
              content: via
                ? `${watcherId === primaryId ? 'You' : '@ultimate'} settled #${to}'s questions (message ${answerId}) for the user${input.dismiss ? ', closed without an answer' : ''}.`
                : input.dismiss
                  ? `The user dismissed #${to}'s questions (message ${answerId}).`
                  : `The user answered #${to}'s questions (message ${answerId}):\n${input.text}`,
            }
          : undefined
      if (notification && watcher) {
        const { kind, data, content } = notification
        await watcher.admit(tx, {
          type: 'write',
          requestId: `${kind}:${data.message}`,
          entry: { kind, data, model: [{ role: 'user', content, timestamp: Date.now() }] },
        })
      }
    }
    await host.emit(tx, MessageSent, {
      message: message.id,
      from,
      to,
      reply: message.reply,
      steer,
    })

    const userAnswerNotAlreadyCountedInChat =
      from === 'user' && answerId !== undefined && typeof to === 'number' && !via
    if (userAnswerNotAlreadyCountedInChat)
      await host.emit(tx, UserInputEvent, {
        conversation: to,
        kind: input.dismiss ? 'dismiss' : 'answer',
        message: message.id,
        length: input.dismiss ? 0 : input.text.length,
        ...device,
      })
    if (to !== 'user')
      await tx.createTask(
        delivery(host),
        {
          message,
          steer,
          note: note ?? starter === to,
          fromLabel,
          toLabel,
          ...(answersReplaced === undefined ? {} : { answersReplaced }),
          ...(leftOpen === undefined ? {} : { stillOpen: leftOpen }),
        },
        {
          conversationId: ROOT_CONVERSATION_ID,
          ownership: { kind: 'conversation' },
          background: true,
        },
      )
    if (receipt && callId !== undefined) receipt.ids[callId] = message.id
    if (requests && requestId !== undefined) requests.ids[requestId] = message.id
    return message.id
  }, ctx)
}
