/** Reconcile in the browser: the entries a reconcile leaves in @ultimate and its threads. Browser-safe. */
import type { ConversationId, EntryId } from '@earendil-works/pi-durable'
import { defineEntry } from '@earendil-works/pi-durable'

/** One line of a reconcile's map (the `reconcile` call's `map` argument, which the divider shows): a subject and the `#conversation/entry` refs (or `#conversation`) it cites. */
export type MapLine = { subject: string; refs: string[] }

/** What a reconcile proposes: a memory change, or a change to the project or the harness (tool, prompt, fix). */
export type Suggestion = { kind: 'memory' | 'project'; text: string; refs: string[] }

/**
 * Why a reconcile input was sent: `idle` while the prompt cache was still warm, `full` when the context reached the
 * background compaction threshold; `tokens` is the context size it was sent at.
 */
export const ReconcileEntry = defineEntry<{ tokens: number; reason?: 'idle' | 'full' }>(
  'topics.reconcile',
)

/** Suggestions from a reconcile of `from` (@ultimate or one of its threads), placed in @ultimate's main conversation. */
export const SuggestionsEntry = defineEntry<{
  from: ConversationId
  at: EntryId
  suggestions: Suggestion[]
}>('topics.suggestions')
