/** The inbox for Solid: everything that waits on the user, and the point where other extensions add to it. */
import { createMemo } from 'solid-js'
import { useAllProvided, ROOT, useDocOf } from '@/sdk/solid'
import { MessagesDoc } from '../messages/refs.ts'
import { emptyMessages } from '../messages/ui.solid.tsx'
import { inboxItems, waitsOnUser } from './items.web.ts'
import { InboxItems, InboxSources } from './points.web.ts'
import { InboxDoc } from './refs.ts'

/**
 * The inbox, urgent first and then oldest first: open questions, non-quiet provided items, the inbox's own open items
 * and every source's questions and items. `all` holds
 * @ultimate's to-dos too, `entries` only what waits on the user; `failures` holds the inline error card of each
 * provider that throws; `loaded` turns true once the open questions have arrived.
 */
export function Waiting() {
  const log = useDocOf(() => ROOT, MessagesDoc)
  const own = useDocOf(() => ROOT, InboxDoc)
  const failures = (<span class="contents" />) as HTMLElement
  const provided = useAllProvided(InboxItems, () => null, failures)
  const sources = useAllProvided(InboxSources, () => null, failures)
  const messages = () => (log() ?? emptyMessages).messages
  const items = () => own()?.items ?? []
  const places = createMemo(() => sources().flat())
  const all = createMemo(() => inboxItems(messages(), provided(), items(), places()))
  const entries = createMemo(() => all().filter(waitsOnUser))
  const loaded = () => log() !== undefined
  return { all, entries, messages, items, provided, places, failures, loaded }
}
/** Provided items, merged into the waiting list and its counters unless marked `quiet: true`, which puts them under Older. */
export { InboxItems } from './points.web.ts'
/**
 * A waiting item, whose unique key selects it from `?inbox=<key>` or `inbox:open { key }`; `at` is when it started
 * waiting, in epoch milliseconds, and orders the list oldest first.
 */
export type { InboxItem } from './points.web.ts'
/**
 * Other places whose open questions and items the inbox shows as its own, through its own rows, reading pane and
 * answer card: another Ultimate instance, say. Provide `provide(InboxSources, () => sources)` from a `web.solid.tsx`.
 */
export { InboxSources } from './points.web.ts'
/**
 * One source: `key` is unique among sources (`career`, `shop@laptop`) and prefixes its entries' keys
 * (`<key>/message:<id>`, `<key>/<kind>:<id>`, which `?inbox=` and `inbox:open { key }` select); `label` names it
 * wherever an asker is named. `offline` makes its entries read-only and dimmed; `urgent` makes every one of them
 * urgent. `messages` and `items` contain its open and recently dismissed entries, including user replies for the latter. `titles` holds its conversations'
 * titles by id. `open` returns the URL of a conversation or inbox entry (`message:<id>`, `<kind>:<id>`) in its own
 * app, or undefined when this page cannot reach it; `answer`, `dismiss` and `done` act on its own messages and items.
 * `ask` sends `text` to its own @ultimate as the user's typed input and resolves to that conversation's id.
 */
export type { InboxSource } from './points.web.ts'
