/** The board for Solid: everything that waits on the user, and the point where other extensions add to it. */
import { createMemo } from 'solid-js'
import { useAllProvided, ROOT, useDocOf } from '@/sdk/solid'
import { MessagesDoc } from '../messages/refs.ts'
import { emptyMessages } from '../messages/ui.solid.tsx'
import { inboxItems, waitsOnUser } from './items.web.ts'
import { InboxItems } from './points.web.ts'
import { BoardDoc } from './refs.ts'

/**
 * The board, oldest first: open questions, other extensions' items and the board's own open items. `all` holds
 * @ultimate's to-dos too, `entries` only what waits on the user; `failures` holds the inline error card of each
 * provider that throws; `loaded` turns true once the open questions have arrived.
 */
export function Waiting() {
  const log = useDocOf(() => ROOT, MessagesDoc)
  const board = useDocOf(() => ROOT, BoardDoc)
  const failures = (<span class="contents" />) as HTMLElement
  const provided = useAllProvided(InboxItems, () => null, failures)
  const messages = () => (log() ?? emptyMessages).messages
  const all = createMemo(() => inboxItems(messages(), provided(), board()?.items))
  const entries = createMemo(() => all().filter(waitsOnUser))
  const loaded = () => log() !== undefined
  return { all, entries, messages, failures, loaded }
}
/** Every provider's waiting items, merged on the board and its counters in waiting order. */
export { InboxItems } from './points.web.ts'
/** A pane to show instead of the focused question, or undefined to keep the board's own pane. */
export { QuestionPane } from './points.web.ts'
/**
 * A waiting item, whose unique key selects it from `?inbox=<key>` or `inbox:open { key }`; `at` is when it started
 * waiting, in epoch milliseconds, and orders the list oldest first.
 */
export type { InboxItem } from './points.web.ts'
