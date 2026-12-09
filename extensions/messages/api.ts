/**
 * Messages: messages between conversations and the user, delivered as inputs or notes. Other extensions send one-way
 * messages and answer the user's open questions here.
 */
import type { EntryId, JsonObject, TaskId, Tx, ConversationId } from '@earendil-works/pi-durable'
import type { Context } from '@earendil-works/chord/context'
import { defineDoc } from '@earendil-works/pi-durable'
import { defineApi } from '../../shared/extension-api.ts'
import type { Device, UiAttribution } from '../../shared/events.ts'
import { MessagesDoc } from './refs.ts'
import type { Message } from './refs.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'

/**
 * The tool call ids of every reply-expected question a conversation asked the user, oldest first, on that
 * conversation. Unlike the message log it is never trimmed, so a call keeps marking where its question was asked.
 */
export const AskedCalls = defineDoc<{ calls: string[] }>({
  kind: 'board.asked-calls',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ calls: [] }),
})
/** Every message between conversations and the user, on the root conversation. */
export const Messages = defineDoc<{ messages: Message[]; next: number }>({
  kind: MessagesDoc.kind,
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ messages: [], next: 1 }),
})

export type MessagesService = {
  /**
   * Reply `text` from the user to open message `messageId`, from the `device` of the person who clicked (stored with
   * the reply; leave it out when an agent or the app answers); returns the reply's message
   * id. Records a `user.input` event. With `call` (a tool call), a receipt commits with the reply, and a replay of
   * that call returns the same id even though the question is closed by then.
   */
  answer(
    messageId: number,
    text: string,
    ctx: Context,
    device?: Device,
    call?: { taskId: TaskId; callId: string },
    by?: UiAttribution,
  ): Promise<number>
  /**
   * The messages that wait on the user's answer, oldest first: each one's id, the conversation that asked, when, and its
   * question in one line (the line its card's header shows).
   */
  openQuestions(
    ctx: Context,
  ): Promise<{ message: number; conversation: ConversationId; at: number; text: string }[]>
  /**
   * Close open message `messageId` unanswered; its sender gets a one-way note. Returns the note's message id. `call`
   * works as for `answer`.
   */
  dismiss(
    messageId: number,
    ctx: Context,
    device?: Device,
    call?: { taskId: TaskId; callId: string },
    by?: UiAttribution,
  ): Promise<number>
  /** Send a one-way message from conversation `from` to `to` (`#id` or `@name`), once per `requestId`. */
  send(
    from: ConversationId,
    input: { to: string; text: string; reply: false },
    requestId: string,
    ctx: Context,
  ): Promise<number>
  /**
   * From the primary agent's conversation `from`, send another project's primary agent (on `machine`, else where it
   * runs) a one-way message: only that Ultimate receives it, and its answer, if any, is its own `tell` back. `reply:
   * true` throws, naming the one-way way; `reply: false` changes nothing. Returns this log's id of the message and the
   * target's id of the delivered one; throws a sentence naming the machine when it cannot be reached. The post is a
   * durable task created with the logged message: a crash before it settles posts again, once per key.
   */
  tell(
    from: ConversationId,
    input: { project: string; machine?: string; text: string; reply?: boolean },
    ctx: Context,
  ): Promise<{ message: number; delivered: number }>
  /**
   * The text of conversation `id`'s settled answer `entry` (a run's `answer`): the text of the `ask` its tool round
   * admitted when the run ended with one, else its text blocks.
   */
  answerText(tx: Tx, id: ConversationId, entry: EntryId): Promise<string>
}
export { MessageSent } from './refs.ts'
export type { Message, Question } from './refs.ts'
export type ExternalDeliveryOutcome = {
  stopReason: string
  answer?: EntryId
  error?: string
}
export type ExternalDelivery = {
  /**
   * Check whether `from` (and `by`, for person/UI actions) may deliver a message or note to `to` before the board
   * mutates card state or enqueues delivery. A no-op when `to` is not driven by this extension.
   */
  authorize(
    to: ConversationId,
    input: {
      from: ConversationId | 'user' | 'remote'
      by?: UiAttribution
      via?: boolean
      note: boolean
    },
    ctx: Context,
  ): Promise<void>
  /**
   * Deliver a board message or note to a conversation driven by an external harness instead of Pi Durable's generation
   * loop, deduplicated by `requestId`. Return `undefined` when `to` is not driven by this extension.
   */
  deliver(
    to: ConversationId,
    input: {
      requestId: string
      from: ConversationId | 'user' | 'remote'
      by?: UiAttribution
      via?: boolean
      text: string
      images: { data: string; mimeType: string }[]
      entry: { kind: string; data: JsonObject }
      note: boolean
    },
    ctx: Context,
  ): Promise<
    | {
        entry: EntryId
        outcome?: ExternalDeliveryOutcome
        done?: Promise<ExternalDeliveryOutcome>
      }
    | undefined
  >
}
/**
 * Deliver messages and notes to conversations driven by an external harness instead of Pi Durable's generation loop.
 * ACP provides it.
 */
export const ExternalMessages = defineApi<ExternalDelivery>()('messages.external')
/** Messages between conversations; core, so `need` it. */
export const MessagesApi = defineApi<MessagesService>()('messages')

export const tier = 'core'
