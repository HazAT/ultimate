/**
 * Goals in the browser: each conversation's goal (what done means, its tasks and the decisions taken on it), and the
 * hands-off goal the user put @ultimate on. Browser-safe.
 */
import type { ConversationId, EntryId } from '@earendil-works/pi-durable'
import { actionRef, docRef } from '../../shared/extension-api.ts'

/** One decision taken instead of asking: on a hands-off goal, in the user's place. */
export type Decision = {
  at: number
  /** What it would have asked. */
  question: string
  /** What it chose. */
  picked: string
  reason: string
  /** The conversation the decision was for. */
  conversation?: ConversationId
  /** The entry of the goal's conversation holding the screenshots it judged, such as a UI preview it approved. */
  images?: EntryId
}

/** How a goal ended: met, blocked (every remaining criterion stuck), or ended by the user. */
export type Ending = {
  at: number
  by: 'user' | 'agent'
  outcome: 'met' | 'blocked' | 'ended'
  summary?: string
}

/** One binary criterion of done: open, met, or blocked after repeated failed tries. */
export type Criterion = { text: string; status: 'open' | 'met' | 'blocked'; tries?: number }

/** One unit of work toward the goal; `child` is the conversation working on it. */
export type Task = {
  title: string
  description?: string
  status: 'todo' | 'in_progress' | 'done' | 'blocked' | 'canceled'
  child?: ConversationId
  verdict?: string
}

export type Goal = {
  id: number
  /** What to reach, in the words of whoever started it. */
  text: string
  startedAt: number
  /** The user is away and @ultimate decides in their place; only the user starts it. */
  handsOff?: true
  criteria: Criterion[]
  tasks: Task[]
  decisions: Decision[]
  /** The "Goal reminder" automation that wakes @ultimate every 30 minutes while a hands-off goal is open. */
  reminder?: string
  /** Set while a hands-off goal is blocked on the user: the reminder is paused until it resumes. */
  waiting?: { reason: string; at: number }
  /** The id of the `goal {action: 'propose'}` tool call whose card started it. */
  proposal?: string
  ended?: Ending
}

/** `{ next, goals }` on each conversation, oldest first; at most one goal is open (no `ended`). A fork starts empty. */
export const GoalDoc = docRef<{ next: number; goals: Goal[] }>('goal')

/** `goal.started` and `goal.report` entries in @ultimate's conversation name their goal. */
export type GoalEntry = { goal: number }

/** `{ text, proposal? }` → the new goal. User-only: puts @ultimate hands-off on it; `proposal` names the proposal card's tool call. */
export const StartAction = actionRef<{ text: string; proposal?: string }, Goal>('goal', 'start')
/** No arguments → the ended goal. User-only: ends @ultimate's hands-off goal; it asks again as usual. */
export const EndAction = actionRef<null, Goal>('goal', 'end')
/** `{ goal, entry }` → the images of a decision's screenshot entry, on the calling conversation's goal. */
export const ImagesAction = actionRef<
  { goal: number; entry: EntryId },
  { data: string; mimeType: string }[]
>('goal', 'images')
