/** Tasks in the browser: when the durable tasks of the task tree first ran, what they are, and the calls that ran lately. Browser-safe. */
import type { ConversationId } from '@earendil-works/pi-durable'
import { actionRef } from '../../shared/extension-api.ts'

/** `{ ids }` → `{ [taskId]: startedAt }`: when each task first ran, in milliseconds; unstarted or gone ones are left out. */
export const StartedAction = actionRef<{ ids: number[] }, Record<string, number>>(
  'tasks',
  'started',
)

/**
 * What a task's input says about it, for naming it in plain words: who a message goes to, which automation, which
 * conversation a chore is for. Fixed for the task's life, so asked once per task. Each field is optional: a kind
 * fills the ones it has.
 */
export type TaskFacts = {
  /** A `board.delivery`'s message; in its `reply` phase the answer goes back to `from`. */
  message?: {
    id: number
    from: ConversationId | 'user' | 'remote'
    to: ConversationId | 'user' | 'remote'
    reply: boolean
    note: boolean
    /** Its first line, shortened. */
    gist: string
  }
  /** The conversation the task works for or waits on, when it is not the one that owns it. */
  conversation?: ConversationId
  /** An automation's name. */
  automation?: string
  /** A tool call's tool name. */
  tool?: string
  /** A lander's source checkout. */
  source?: string
}

/** `{ ids }` → `{ [taskId]: facts }`; gone tasks are left out. */
export const DescribeAction = actionRef<{ ids: number[] }, Record<string, TaskFacts>>(
  'tasks',
  'describe',
)

/** One finished top-level call from the call trace: a tool, model, action, service or reactor call. */
export type RecentCall = {
  id: string
  /** When it started, ISO. */
  at: string
  ms: number
  kind: string
  name: string
  ok: boolean
  error?: string
  conversation?: ConversationId
  /** How many successful calls of this name it stands for, itself included, when more than one. */
  times?: number
}

/**
 * `null` → the 20 newest finished top-level calls of the last 500 the trace recorded, newest first, leaving out this
 * panel's own reads. A successful call stands for the older successful calls of the same name (`times`), so a
 * page's status checks take one row; a failed call always has its own row.
 */
export const RecentAction = actionRef<null, RecentCall[]>('tasks', 'recent')
