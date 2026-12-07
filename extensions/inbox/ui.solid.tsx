/** Inbox for Solid: the open questions and waiting items. */
import { createMemo } from 'solid-js'
import { useAllProvided, ROOT, useDocOf } from '@/sdk/solid'
import { MessagesDoc } from '../messages/refs.ts'
import { emptyMessages } from '../messages/ui.solid.tsx'
import { inboxItems } from './items.web.ts'
import { InboxItems } from './points.web.ts'

/**
 * Everything that waits on the user, oldest first: open questions and other extensions' items. `failures` holds the
 * inline error card of each provider that throws; `loaded` turns true once the open questions have arrived.
 */
export function Waiting() {
  const log = useDocOf(() => ROOT, MessagesDoc)
  const failures = (<span class="contents" />) as HTMLElement
  const provided = useAllProvided(InboxItems, () => null, failures)
  const messages = () => (log() ?? emptyMessages).messages
  const all = createMemo(() => inboxItems(messages(), provided()))
  const entries = createMemo(() => all().filter((entry) => entry.settledAt === undefined))
  const loaded = () => log() !== undefined
  return { entries, all, messages, failures, loaded }
}
/** Provider items shown in the Inbox, with only unsettled items counted as waiting. */
export { InboxItems } from './points.web.ts'
/** A pane to show instead of the focused question, or undefined to keep the Inbox's own pane. */
export { QuestionPane } from './points.web.ts'
/**
 * A waiting item, whose unique key selects it from `?inbox=<key>` or `inbox:open { key }`; `at` is when it started
 * waiting, in epoch milliseconds. Keep the key and asked time when setting `settled`, and supply a read-only pane.
 */
export type { InboxItem } from './points.web.ts'
