/**
 * Messages in the browser: every message between conversations and the user, which the sidebar, the message cards
 * and the sounds read, and the event of a question to the user. Browser-safe.
 * Stored identifiers keep the board prefix because history, tasks and events persist under them.
 */
import type { ConversationId, EntryId } from '@earendil-works/pi-durable'
import { actionRef, docRef } from '../../shared/extension-api.ts'
import { defineEvent } from '../../shared/events.ts'
import type { Remote } from '../entries/refs.ts'
import type { Writer } from '../../shared/events.ts'

export type { DeliveredMessage, Remote } from '../entries/refs.ts'

/**
 * One question an agent asks the user with a message, as the `message` tool's `questions` argument declares it: the
 * answer card renders exactly this. `ref` is the number the message gives it ("2") and an option's `key` its letter
 * ("a"), so an answer can name them. An option's `preview` is Markdown shown beside it (a diff, a sketch); `scale`
 * bounds a numbered rating with its end labels; `placeholder` hints a typed answer.
 */
export type Question = {
  text: string
  kind: 'choice' | 'multi' | 'confirm' | 'text' | 'scale'
  ref?: string
  options?: {
    label: string
    detail?: string
    recommended?: boolean
    key?: string
    preview?: string
  }[]
  scale?: { min: number; max: number; low?: string; high?: string }
  placeholder?: string
}

/** One message as the log stores it; a user's answer or dismissal carries who clicked it. */
export type Message = {
  id: number
  /** `remote`: another project's Ultimate, named by `remote`. */
  from: ConversationId | 'user' | 'remote'
  to: ConversationId | 'user' | 'remote'
  text: string
  at: number
  reply: boolean
  re?: number
  state: 'sent' | 'delivered' | 'answered' | 'dismissed' | 'failed' | 'stopped'
  entry?: EntryId
  answer?: EntryId
  error?: string
  /** The tool call that sent it: `message`'s or `branch`'s own id, `<script>/<n>` for a nested codemode call. */
  call?: string
  /** Images forwarded with it: the sender's entry that holds them, attached to the recipient's input on delivery. */
  images?: { entry: EntryId; count: number }
  /** A branch's final answer routed to its starter after it stopped with nothing under way: it awaits the starter. */
  report?: true
  /** The sender's final answer this message carries on to its starter or branch: the answer's entry. */
  routed?: EntryId
  /** A branch's report answering routed answers only: the starter's answer to it stays local. */
  echo?: true
  /** The other project's Ultimate a `remote` side names. */
  remote?: Remote
  /** The questions a reply-expected message to the user asks, answered on its card. */
  questions?: Question[]
  /** A user answer or dismissal that @ultimate settled for the user, not their own click. */
  via?: Via
  /**
   * Why a question to the user closed without the user: its asker replaced it with question `replacedBy` (the user
   * may still answer it), or its asker was concluded.
   */
  closed?: { replacedBy: number } | { concluded: true }
} & Partial<Writer>
/** Where @ultimate settled a question for the user: its conversation, and the user's input it read the answer from. */
export type Via = { conversation: ConversationId; entry?: EntryId }
export type MessagesData = { messages: Message[]; next: number }

/** A branch's question pointer in @ultimate. */
export type QuestionNotice = {
  message: number
  from: ConversationId
  call?: string
  summary?: string
  dismissed?: boolean
  via?: Via
}

/** The conversation that started a branch, read-only in the browser. */
export const StartedDoc = docRef<{ by?: ConversationId }>('board.started')

/** Every message between conversations and the user, oldest first, on conversation 1. */
export const MessagesDoc = docRef<MessagesData>('board')

/**
 * `{ conversation, call }` → `{ entry }`: the response in `conversation`'s history that made tool call `call` (a
 * message's `call`), however old; no `entry` when the history has none.
 */
export const CallerAction = actionRef<
  { conversation: ConversationId; call: string },
  { entry?: EntryId }
>('messages', 'caller')

/**
 * `{ messageId, text, dismiss? }` → `{ id }`: @ultimate (or one of its threads) settles the user's open question
 * `messageId` for them, from what they said in its chat: `text` is their answer, in their words or the picks read
 * from them, sent to the asker as the user's reply; with `dismiss`, `text` says why it no longer matters and the
 * asker gets a note. The answer records `via`, so the card shows @ultimate settled it. Refused from anyone else.
 */
export const SettleAction = actionRef<
  { messageId: number; text: string; dismiss?: boolean },
  { id: number }
>('messages', 'settle')

/** One answered question: the question's text and the chosen or typed answer, a multiple choice's as a list. */
export type Answer = { question: string; answer: string | string[] }
/** What answers a message: answers to its questions with an optional note, or free text. */
export type Reply = { answers?: Answer[]; note?: string; text?: string }

/**
 * `{ messageId, answers?, note? }` or `{ messageId, text }` → `{ id }`: the user answers open message `messageId` with
 * a reply to its sender, from its questions (`note` goes after the answer lines) or as free text; `id` is the reply's
 * message id. `in`, the conversation whose transcript showed the card: when it is a thread of the asker's watcher,
 * the answer's note goes to that thread instead of the watcher, and to nobody when the thread asked. Fails when the message no longer
 * waits on the user.
 */
export const AnswerAction = actionRef<
  { messageId: number; answers?: Answer[]; note?: string; text?: string; in?: number },
  { id: number }
>('messages', 'answer')

/**
 * `{ messageId }` → `{ id }`: the user closes open message `messageId` without an answer; its sender gets a one-way
 * note, `id`, that starts no run. Fails when the message no longer waits on the user.
 */
export const DismissAction = actionRef<{ messageId: number }, { id: number }>('messages', 'dismiss')

/**
 * Message `message` was posted from `from` to `to`; `reply` whether it waits for an answer, `steer` whether it
 * steers a busy recipient. Never its text. Emitted in the posting commit; answers are no posts.
 */
export const MessageSent = defineEvent<{
  message: number
  from: ConversationId | 'user' | 'remote'
  to: ConversationId | 'user' | 'remote'
  reply: boolean
  steer: boolean
}>('board.sent')
