/** Threads: forks of @ultimate or a standing agent with full history, started inside another extension's commit. */
import type { ConversationId, EntryId, Tx } from '@earendil-works/pi-durable'
import { defineApi } from '../../shared/extension-api.ts'
import type { Writer } from '../../shared/events.ts'

/** What a thread starts from: its `source`, the entry it replies to (`at`), and its first message. */
export type StartInput = {
  source: ConversationId
  at?: EntryId
  text: string
  images?: { data: string; mimeType: string }[]
}

export type ThreadsService = {
  /**
   * Inside `tx`, fork `input.source` (a standing agent) after its entry `answer` as a thread and post `input.text` as
   * the thread's first input, written by `writer`; returns the thread. Use it to create a thread together with your
   * own record of it; the `start` action is this plus its user-input event.
   */
  startIn(tx: Tx, input: StartInput, answer: EntryId, writer?: Writer): Promise<ConversationId>
}
/** The threads service; `need` it, threads is optional. */
export const Threads = defineApi<ThreadsService>()('threads')
