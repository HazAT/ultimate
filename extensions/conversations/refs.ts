/**
 * Conversations in the browser: the overview of what each conversation is about, and the actions that rename,
 * conclude and resume conversations and pick the summary model. Browser-safe.
 */
import type { ConversationId, EntryId } from '@earendil-works/pi-durable'
import { actionRef, docRef } from '../../shared/extension-api.ts'
import { defineEvent } from '../../shared/events.ts'
import type { KeptWork, OverviewState, SummaryRecord } from './types.ts'

/**
 * Pi compacted conversation `conversation`: its summary is entry `entry`; `reason` is Pi's (`threshold`, `overflow`,
 * `manual`). Emitted in a commit of its own right after Pi's, which has no hook; opening announces any a stop missed
 * (`compactions.ts`).
 */
export const Compacted = defineEvent<{
  conversation: ConversationId
  entry: EntryId
  reason?: string
}>('conversations.compacted')

/** Conversation `conversation` ended a run with final answer `entry`; emitted once per run, after its inputs settled. */
export const Answered = defineEvent<{ conversation: ConversationId; entry: EntryId }>(
  'conversations.answered',
)

/**
 * Top-level conversations were concluded: `conversations` includes their owned descendants, ascending.
 * `by` is the caller's conversation, `landing`, or `user` for a UI conclusion.
 * Emitted in the commit that concludes them (the Conclude action, a landing, a thread closing), so whatever a
 * conversation held outside the store can be freed exactly when it ends.
 */
export const Concluded = defineEvent<{
  conversations: ConversationId[]
  by: ConversationId | 'landing' | 'user'
}>('conversations.concluded')

/**
 * How full conversation `id`'s context is: `tokens` its next request carries (the latest answer's prompt, or after a
 * compaction or reset an `estimated` count until the next answer), `window` its model's context window and `percent`
 * the two as 0–100. Fields are absent while unknown (no model window, an estimate that failed). `at` is when it was
 * measured (Unix milliseconds: the answer/head message's timestamp, or the estimate time if absent). `entry` is the
 * source assistant or head entry id, used to recover missed updates on open. One per conversation, kept by the server
 * from Pi's answers, compactions, resets and model changes.
 */
export type ContextUsage = {
  tokens?: number
  window?: number
  percent?: number
  estimated?: boolean
  at: number
  entry?: EntryId
}
/** The context fill of a conversation, on that conversation. */
export const ContextDoc = docRef<ContextUsage>('conversations.context')

/** The effective `summaryModel` setting and where it comes from. */
export type SummaryModelSetting = {
  value: unknown
  source: 'default' | 'user' | 'project'
  /** Without a pin: the model family summaries run on (`modelFamilies`). */
  family?: string
  default: string
  /** The project's settings file, when it decides the model. */
  path?: string
}

/** `{ [name]: { title?, icon?, tint? } }`: how each standing agent's definition asks to be named and its mark to look, on conversation 1. */
export const MarksDoc = docRef<Record<string, AgentMarkStyle>>('conversations.agent-marks')
/** A definition's `title` (its display name), `icon` (a lucide name) and `tint` (one of lib/marks.shared.ts `markTints`). */
export type AgentMarkStyle = { title?: string; icon?: string; tint?: string }

/**
 * What makes a conversation a thread: it forked `source` at entry `at` with full history, and acts for `root`, the
 * first conversation up its chain of threads (a thread of @ultimate acts as @ultimate). `summary` is one paragraph on
 * the source's history before the fork, once the summary model wrote it. Empty on every other conversation.
 */
export type ThreadState = {
  source?: ConversationId
  at?: EntryId
  root?: ConversationId
  summary?: string
}
/** A thread's origin, on the thread (see `ThreadState`). */
export const ThreadDoc = docRef<ThreadState>('conversations.thread')

/** Each conversation's summary, feature, activity and assessment, on conversation 1. */
export const OverviewDoc = docRef<OverviewState>('ultimate.conversation-overview')

/** `{ id, title }` → `{ ok }`: rename top-level conversation `id`; a blank title lets its first message name it again. */
export const RenameAction = actionRef<{ id: ConversationId; title: string }, { ok: boolean }>(
  'conversations',
  'rename',
)
/**
 * `{ ids, force? }` → `{ concluded, skipped, refused, stopped, previews, kept }`: conclude these conversations, stop
 * the work they and their subagents still run (`stopped` lists the conversations that were busy) and the previews they
 * started (`previews`, by instance id), then free their worktrees; `kept` lists the worktrees kept because they are
 * busy or hold unlanded work. Subagents among the ids are listed in `skipped` with their owner and left alone unless it
 * is listed too: they conclude with it. An agent call leaves open any conversation whose tree has a running task unless
 * `force: true` is passed, returning each in `refused` with `{ id, busy, reason: 'busy' }`.
 * A caller inside a concluded tree is not stopped: it would wait on itself.
 */
export const ConcludeAction = actionRef<
  { ids: ConversationId[]; force?: boolean },
  {
    concluded: ConversationId[]
    skipped: { id: ConversationId; owner: ConversationId }[]
    refused: { id: ConversationId; busy: ConversationId[]; reason: 'busy' }[]
    stopped: ConversationId[]
    previews: string[]
    kept: KeptWork[]
  }
>('conversations', 'conclude')
/** `{ ids }` → `{ resumed }`: resume these conversations and their ancestors; `resumed` lists the ones concluded before. */
export const ResumeAction = actionRef<{ ids: ConversationId[] }, { resumed: ConversationId[] }>(
  'conversations',
  'resume',
)
/**
 * `{ ids }` → `{ [id]: { turns, calls, cost, lastAt? } }`: each conversation's own input and tool call counts,
 * cost in dollars and latest model message timestamp (Unix milliseconds). Unknown ids are omitted.
 */
export const ActivityAction = actionRef<
  { ids: ConversationId[] },
  Record<string, { turns: number; calls: number; cost: number; lastAt?: number }>
>('conversations', 'activity')
/** `{ id }` → conversation `id`'s summaries, newest first, at most 50: what the sidebar's history popover shows. */
export const SummariesAction = actionRef<{ id: ConversationId }, SummaryRecord[]>(
  'conversations',
  'summaries',
)
/** No arguments → the effective summary model setting. */
export const SummaryModelAction = actionRef<null, SummaryModelSetting>(
  'conversations',
  'summaryModel',
)
/**
 * `{ value }` → the new effective setting: set `summaryModel` ("provider/id[:thinking]") in the user's settings, or
 * remove it with `null`. Refuses while the project's settings decide it.
 */
export const SetSummaryModelAction = actionRef<{ value: string | null }, SummaryModelSetting>(
  'conversations',
  'setSummaryModel',
)
