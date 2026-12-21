/** The inbox for Solid: everything that waits on the user, and the point where other extensions add to it. */
import { createMemo } from 'solid-js'
import { useAllProvided, ROOT, useDocOf } from '@/sdk/solid'
import { MessagesDoc } from '../messages/refs.ts'
import { emptyMessages } from '../messages/ui.solid.tsx'
import { closedItems, inboxItems, waitsOnUser } from './items.web.ts'
import { InboxItems } from './points.web.ts'
import { InboxDoc } from './refs.ts'

/**
 * The inbox, oldest first: open questions, other extensions' items and the inbox's own open items. `all` holds
 * @ultimate's to-dos too, `entries` only what waits on the user; `failures` holds the inline error card of each
 * provider that throws; `loaded` turns true once the open questions have arrived; `closed` reads what the user answered,
 * completed or dismissed, newest first.
 */
export function Waiting() {
  const log = useDocOf(() => ROOT, MessagesDoc)
  const own = useDocOf(() => ROOT, InboxDoc)
  const failures = (<span class="contents" />) as HTMLElement
  const provided = useAllProvided(InboxItems, () => null, failures)
  const messages = () => (log() ?? emptyMessages).messages
  const all = createMemo(() => inboxItems(messages(), provided(), own()?.items))
  const entries = createMemo(() => all().filter(waitsOnUser))
  const loaded = () => log() !== undefined
  const closed = () => closedItems(messages(), own()?.items)
  return { all, entries, closed, failures, loaded }
}
/** Every provider's waiting items, merged on the inbox and its counters in waiting order. */
export { InboxItems } from './points.web.ts'
/**
 * A waiting item, whose unique key selects it from `?inbox=<key>` or `inbox:open { key }`; `at` is when it started
 * waiting, in epoch milliseconds, and orders the list oldest first.
 */
export type { InboxItem } from './points.web.ts'
/**
 * Extra buttons beside a to-do's own actions. A provider gets the `item`, the `prompt` that asks @ultimate to work on
 * it, and `run`, which clears the stale error and shows a rejection under the buttons.
 */
export { TodoActions } from './points.web.ts'
