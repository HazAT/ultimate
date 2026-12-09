/**
 * Entry kinds that core extensions on both sides of a dependency read: one extension writes them, another renders or
 * routes them, and neither may import the other. Browser-safe.
 */
import { defineEntry } from '@earendil-works/pi-durable'
import type { ConversationId } from '@earendil-works/pi-durable'
import type { Writer } from '../../shared/events.ts'

/** A note's data: from another conversation, or with `source: 'finished'` a notify result. */
export type NoteData = {
  text: string
  from?: ConversationId
  title?: string
  source?: 'finished'
}

/** A note received from another conversation. Lineage writes it. */
export const NoteEntry = defineEntry<NoteData>('lineage.note')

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
/** A message or reply delivered to a conversation; a user's answer or dismissal on a card carries who clicked it. */
export type DeliveredMessage = {
  id: number
  from: ConversationId | 'user' | 'remote'
  text: string
  reply?: boolean
  re?: number
  routed?: true
  echo?: true
  delivery?: 'note' | 'steer' | 'followUp'
  images?: number
  remote?: Remote
  failed?: boolean
  stopped?: boolean
} & Partial<Writer>

/** Message delivered as a conversation input. */
export const MessageEntry = defineEntry<DeliveredMessage>('board.message')

/** Reply delivered as a conversation input. */
export const ReplyEntry = defineEntry<DeliveredMessage>('board.reply')

/** An automation input delivered to a subscriber or its watcher. */
export type AutomationInput = {
  id: string
  name: string
  text: string
}

/** Fired trigger delivered to a subscriber. */
export const FiredEntry = defineEntry<AutomationInput>('automations.fired')
