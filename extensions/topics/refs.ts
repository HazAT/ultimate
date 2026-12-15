/** Topics in the browser: the topics document, its actions and the entry kinds topic threads carry. Browser-safe. */
import type { ConversationId } from '@earendil-works/pi-durable'
import { defineEntry } from '@earendil-works/pi-durable'
import { actionRef, docRef } from '../../shared/extension-api.ts'

/** The three sections of a topic's catch-up note, written at `at` (Unix milliseconds). */
export type CatchUp = { at: number; here: string; elsewhere: string; open: string }

/**
 * One topic: a subject the user comes back to over weeks. `thread` is its long-lived thread of @ultimate; `members`
 * the conversations that belong to it (the thread's branches and threads, by lineage, plus any placed by hand).
 * `kindHistory` lists each kind it had before, oldest first, with when it changed. `movedAt` is its last activity.
 * `handoff` is when its thread replaced its forked history with its own handoff.
 */
export type Topic = {
  id: string
  name: string
  kind: string
  kindHistory: { kind: string; until: number }[]
  thread: ConversationId
  members: ConversationId[]
  summary?: string
  catchUp?: CatchUp
  movedAt: number
  createdAt: number
  handoff?: number
  archived?: true
}

/** `{ kinds, topics }` on conversation 1: the kinds in order (data, @ultimate adds more) and every topic by id. */
export type TopicsState = { kinds: string[]; topics: Record<string, Topic> }
/** The topics document on conversation 1. */
export const TopicsDoc = docRef<TopicsState>('topics')

/**
 * `{ name, kind, text? }` → `{ id, thread }`: create a topic of `kind` (an existing kind or a new one) with a new
 * thread of @ultimate whose first message is `text` (default: the topic's name). The thread writes its own handoff first.
 */
export const CreateAction = actionRef<
  { name: string; kind: string; text?: string },
  { id: string; thread: ConversationId }
>('topics', 'create')
/** `{ id, kind?, name?, archived? }` → the topic: rename it, change its kind (recorded in its history), or archive it. */
export const UpdateAction = actionRef<
  { id: string; kind?: string; name?: string; archived?: boolean },
  Topic
>('topics', 'update')
/**
 * `{ name, kind, thread, members? }` → `{ id }`: make an existing thread of @ultimate a topic, with `members` placed
 * in it. Its thread writes its handoff on its next wake. For the first clustering of existing threads.
 */
export const AdoptAction = actionRef<
  { name: string; kind: string; thread: ConversationId; members?: ConversationId[] },
  { id: string }
>('topics', 'adopt')
/** `{ id }` → `{ queued }`: refresh a topic's summary and catch-up note now, on the summary model. */
export const RefreshAction = actionRef<{ id: string }, { queued: boolean }>('topics', 'refresh')

/** A topic's catch-up note, placed with the input that wakes its thread. */
export const CatchUpEntry = defineEntry<{ topic: string } & CatchUp>('topics.catchup')
/** The note asking a topic thread to write its own handoff, placed with its first input as a topic. */
export const HandoffAskEntry = defineEntry<{ topic: string }>('topics.handoff-ask')
