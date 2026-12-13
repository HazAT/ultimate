/**
 * Hub in the browser: the open items of every other running Ultimate instance, read live from each, and the actions
 * that answer, dismiss or tick them through that instance's own actions. Browser-safe.
 */
import type { ConversationId } from '@earendil-works/pi-durable'
import { actionRef } from '../../shared/extension-api.ts'
import type { Item } from '../inbox/refs.ts'
import type { Answer, Message } from '../messages/refs.ts'

export type { Item } from '../inbox/refs.ts'
export type { Answer, Message } from '../messages/refs.ts'

/**
 * One other instance as the hub last saw it. `key` is its project's name, `name@machine` on another machine.
 * `offline` holds since when its stream is lost; its lists are then the last ones seen, read-only.
 */
export type Source = {
  key: string
  label: string
  machine?: string
  url: string
  tailnetPort?: number
  offline?: { since: number }
  /** Every open question and user to-do of this instance pushes to the phone, not only urgent questions. */
  urgent: boolean
  /** Its open questions and recently dismissed messages to the user. */
  messages: Message[]
  /** Its open items and recently dismissed notices and failures owned by the user. */
  items: Item[]
  /** Titles of the conversations its messages and items name, by conversation id. */
  titles: Record<number, string>
}

/** One unread answer, derived from the owning instance's live state. `source` is absent for this instance. */
export type UnreadAnswer = {
  source?: string
  label: string
  conversation: ConversationId
  name: string
  at: number
  summary: string
  asked?: string
  quiet?: true
}

/** No arguments → other instances in discovery order and unread answers from every instance, including this one. */
export const SourcesAction = actionRef<null, { sources: Source[]; answers: UnreadAnswer[] }>(
  'hub',
  'sources',
)

/** `{ source?, conversation, at }` marks the answer seen at its owning instance. User only. */
export const SeenAction = actionRef<{ source?: string; conversation: number; at: number }, null>(
  'hub',
  'seen',
)

/**
 * `{ source, messageId, answers?, note?, text? }` → that instance's answer `{ id }`: the user answers open question
 * `messageId` of `source` there. Only the user may call it; an offline source fails.
 */
export const AnswerAction = actionRef<
  { source: string; messageId: number; answers?: Answer[]; note?: string; text?: string },
  { id: number }
>('hub', 'answer')

/** `{ source, messageId }` → `{ id }`: the user dismisses open question `messageId` of `source`. User only. */
export const DismissAction = actionRef<{ source: string; messageId: number }, { id: number }>(
  'hub',
  'dismiss',
)

/** `{ source, id }` → the item: the user ticks or dismisses item `id` of `source`. User only. */
export const DoneAction = actionRef<{ source: string; id: number }, Item>('hub', 'done')

/**
 * `{ source, text }` → `{ conversation }`: the user sends `text` to `source`'s own @ultimate as typed input, queued
 * behind its current turn; `conversation` is that @ultimate's id there. User only; an offline source fails.
 */
export const AskAction = actionRef<{ source: string; text: string }, { conversation: number }>(
  'hub',
  'ask',
)

/** `{ source, urgent }` → `{ urgent }`: whether all of `source`'s open questions and user items push. User only. */
export const UrgentAction = actionRef<{ source: string; urgent: boolean }, { urgent: boolean }>(
  'hub',
  'urgent',
)
