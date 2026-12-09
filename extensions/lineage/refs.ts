/**
 * Lineage in the browser: the project memory, the forget action and the branch event. Browser-safe.
 */
import { defineEntry } from '@earendil-works/pi-durable'
import type { ConversationId, EntryId } from '@earendil-works/pi-durable'
import { actionRef, docRef } from '../../shared/extension-api.ts'
import { defineEvent } from '../../shared/events.ts'

/** One project memory: a durable decision, fact or lesson a future branch needs, or a shelved feature's archive entry. */
export type MemoryItem = {
  kind: 'decision' | 'fact' | 'lesson' | 'archive'
  /** One line, at most 120 characters: what the index shows. */
  line: string
  /** The full memory, at most 2000 characters; an archive entry's at most 10000. */
  body: string
  /** Where it was learned, `#<conversation>/<entry>`. */
  source?: string
  /** When it was last written, epoch ms. */
  updated: number
}
/** `{ memories }` on conversation 1: the project memory by slug (`^[a-z0-9][a-z0-9-]{0,47}$`), at most 150. */
export const MemoryDoc = docRef<{ memories: Record<string, MemoryItem> }>('lineage.memory')
/** `{ slug }` → `{ summary }`: delete project memory `slug`. User-only. */
export const ForgetAction = actionRef<{ slug: string }, { summary: string }>('lineage', 'forget')

/**
 * A branch started: conversation `id` forked from `from` at entry `at`, its prompt `intent` and, when its starter gave
 * one, its `title`. Emitted in the forking commit, before the branch's first run; react to it to set up a new branch's
 * own state.
 */
export const Branched = defineEvent<{
  id: ConversationId
  from: ConversationId
  at: EntryId
  intent: string
  title?: string
}>('lineage.branched')

/** A notify result delivered as an input. */
export const FinishedEntry = defineEntry<{
  from: ConversationId
  title?: string
  text: string
}>('lineage.finished')
