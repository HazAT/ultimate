/** Reconcile in the browser: the entries a reconcile leaves in @ultimate and its threads, and the predicted next prompt. Browser-safe. */
import type { ConversationId, EntryId } from '@earendil-works/pi-durable'
import { defineEntry } from '@earendil-works/pi-durable'
import { actionRef, docRef } from '../../shared/extension-api.ts'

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

/**
 * The prompt the user will likely type next, predicted after answer `after`: plain text the empty composer offers until
 * a newer input or answer. `shown` and `accepted` record that a person saw it and took it into the box.
 */
export type NextPrompt = {
  suggestion?: { after: EntryId; text: string; shown?: true; accepted?: true }
}
/** The predicted next prompt of @ultimate or one of its threads, on that conversation. */
export const NextDoc = docRef<NextPrompt>('topics.next')

/**
 * How predictions fare over the project: `asked` of the model, of which it found nothing obvious (`quiet`) or `failed`
 * (`lastError`); how many a person was `shown` and `accepted`; and the tokens they took: `read` from the prompt cache,
 * `written` (not cached before) and `output`.
 */
export type NextCounts = {
  asked: number
  quiet: number
  failed: number
  shown: number
  accepted: number
  read: number
  written: number
  output: number
  lastError?: string
}
/** The project's prediction counts, on conversation 1. */
export const NextCountsDoc = docRef<NextCounts>('topics.next-counts')

/**
 * `{ conversation, after, accepted? }` → `{ counted }`: count that a person saw, or with `accepted` took, the prompt
 * predicted after answer `after`; once each per prediction, never for an agent's page.
 */
export const NextSeenAction = actionRef<
  { conversation: ConversationId; after: EntryId; accepted?: boolean },
  { counted: boolean }
>('topics', 'nextSeen')
