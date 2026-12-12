/**
 * Entry kinds that core extensions on both sides of a dependency read: one extension writes them, another renders or
 * routes them, and neither may import the other. Browser-safe.
 */
import { defineEntry } from '@earendil-works/pi-durable'
import type { ConversationId, EntryId } from '@earendil-works/pi-durable'
import type { Writer } from '../../shared/events.ts'

/**
 * Another project's Ultimate: its project and machine, and `id`, that instance's id of the same message (the sender's
 * for an incoming one, the target's once an outgoing one is delivered).
 */
export type Remote = {
  project: string
  machine: string
  id?: number
  /** The sender's random key for the message: the target delivers it once. */
  key: string
}
/** One answered question: its text and the chosen or typed answer, a multiple choice's as a list. */
export type Answer = { question: string; answer: string | string[] }
/** Where @ultimate settled a question for the user: its conversation and the user's input it read. */
export type Via = { conversation: ConversationId; entry?: EntryId }
/** The structured fields on the user's reply to a question card. */
export type QuestionReply = {
  response?: { answers: Answer[]; note?: string }
  dismissed?: true
  via?: Via
}

/** A message or reply delivered to a conversation; a user's answer or dismissal on a card carries who clicked it. */
export type DeliveredMessage = {
  id: number
  from: ConversationId | 'user' | 'remote'
  text: string
  reply?: boolean
  re?: number
  /** The sender's entry a report carries: its answer, or the input whose run failed. */
  routed?: EntryId
  echo?: true
  delivery?: 'note' | 'steer' | 'followUp'
  images?: number
  remote?: Remote
  failed?: boolean
  stopped?: boolean
} & Partial<Writer> &
  QuestionReply

/** Message delivered as a conversation input. */
export const MessageEntry = defineEntry<DeliveredMessage>('board.message')

/** An automation input delivered to a subscriber or its watcher. */
export type AutomationInput = {
  id: string
  name: string
  text: string
}

/** Fired trigger delivered to a subscriber. */
export const FiredEntry = defineEntry<AutomationInput>('automations.fired')
