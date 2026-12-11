import { defineEntry } from '@earendil-works/pi-durable'
import type { ConversationId, EntryId } from '@earendil-works/pi-durable'
import type { ThreadNote } from './refs.ts'

export type ThreadStart = {
  source: ConversationId
  at: EntryId
  replyTo?: EntryId
  posted?: true
}

export const StartEntry = defineEntry<ThreadStart>('threads.start')
export const NoteEntry = defineEntry<ThreadNote>('threads.note')
