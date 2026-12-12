/** Threads in the browser: the action that starts one and the entry of the one-line notes in its source. Browser-safe. */
import type { ConversationId, EntryId } from '@earendil-works/pi-durable'
import { actionRef } from '../../shared/extension-api.ts'

/**
 * `{ source, at?, text, images? }` → `{ id }`: fork `@ultimate` or a standing agent (`label === 'agent'`) with full
 * history as a thread and post `text` (and pasted `images`) there as the user's first message; the thread answers,
 * the source does not. Without `at` it forks after the source's last finished answer; with `at`, after that entry
 * (and the tool results that close it). Rejects non-`agent` sources.
 */
export const StartAction = actionRef<
  {
    source: ConversationId
    at?: EntryId
    text: string
    images?: { data: string; mimeType: string }[]
  },
  { id: ConversationId }
>('threads', 'start')

/**
 * What a `threads.note` entry in a thread's source records: one outcome of thread `thread`. A thread started from the
 * composer carries its first `message` (text and pasted images), which the source shows as the user's own message.
 */
export type ThreadNote =
  | {
      thread: ConversationId
      event: 'started'
      title?: string
      message?: { text: string; images?: { data: string; mimeType: string }[] }
    }
  | { thread: ConversationId; event: 'branched'; branch: ConversationId; title?: string }
  | { thread: ConversationId; event: 'landed'; branch: ConversationId; sha: string }
  | { thread: ConversationId; event: 'closed'; title?: string }
