/** The board in the browser: what waits on the user and @ultimate beside the open questions. Browser-safe. */
import type { ConversationId } from '@earendil-works/pi-durable'
import { actionRef, docRef } from '../../shared/extension-api.ts'
import { defineEvent } from '../../shared/events.ts'

/**
 * One board item: a to-do, a server notice or a failed run. `done` is when it was ticked or dismissed, epoch ms;
 * absent while it is open. `conversation` is the one it is about (a failed run's).
 */
export type Item = {
  id: number
  kind: 'todo' | 'notice' | 'failure'
  text: string
  owner: 'user' | 'ultimate'
  /** When it was added, epoch ms. */
  at: number
  conversation?: ConversationId
  done?: number
}
/** `{ next, items }` on conversation 1: every open item and the last 50 done ones, oldest first. */
export const BoardDoc = docRef<{ next: number; items: Item[] }>('todos')

/** `{ text, owner }` → the new to-do. User-only; @ultimate uses its `todo` tool, server code `BoardApi`. */
export const AddAction = actionRef<{ text: string; owner: Item['owner'] }, Item>('board', 'add')
/** `{ id }` → the item, ticked or dismissed. User-only. */
export const DoneAction = actionRef<{ id: number }, Item>('board', 'done')

/**
 * A run failed and was reported; the board keeps it as a failure item. `owner` is 'user' when no agent was told of
 * it (@ultimate's own failed run), else 'ultimate'. Emit it in the commit that records the report.
 */
export const RunFailed = defineEvent<{
  conversation: ConversationId
  text: string
  owner: 'user' | 'ultimate'
}>('board.failed')
