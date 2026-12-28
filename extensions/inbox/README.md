The Inbox: everything that waits on the user, oldest first, answered in place. It is the first tab after Agent (surface id `board`, kept so a stored surface choice still opens it). Core tier.

## Items

- **Questions** stay on their message in the Messages log (`ask`'s delivery and its guarantees are all Messages'). The
  inbox only indexes the open ones, live and never copied. A question leaves the moment it is answered, dismissed,
  replaced or closed, wherever that happened.
- **To-dos, notices and failed runs** are inbox items in the `todos` document on conversation 1 (conversation scope,
  latest history, initial on fork). The document holds
  `{ next, items: [{ id, kind: 'todo' | 'notice' | 'failure', text, owner: 'user' | 'ultimate', at, conversation?, done? }] }`,
  oldest first. Version 2 added `kind`; a stored version 1 list reads as to-dos. Text is trimmed, nonempty and at most
  300 characters. Ticking keeps the newest 50 done items and drops older ones; open items are never dropped.
  - A **to-do** is an item without a card: `todo` adds it, and the user adds one in the inbox's field.
  - A **notice** is a server notice (an `ultimate.notice` event: an extension's `host.notice`, a failed build or
    cleanup). One stays open per text until it is dismissed. Toasts still flash for what answers the user's own
    action in the page (a failed command or action, a refused subscription), from this extension's overlay; they
    fade, and nothing of them stays.
  - A **failure** is a run watchdog reported. Watchdog emits `inbox.failed` (`RunFailed`) in the commit that
    records the report, and the inbox adds the item from that event, so an inbox problem never holds a report back. It is owned by the user when no agent was told of it (@ultimate's own failed run), else
    by 'ultimate'.
- **Provided items**: another extension puts its own things to do on the inbox (a command to run in a terminal,
  say) by providing the `InboxItems` point (`inbox.items`) from its `web.solid.tsx`:
  `provide(InboxItems, () => items)`, where `items` is an accessor of `{ key, at, conversation?, tag, title, gist?, pane }[]`.
  `key` is unique across providers (`shell:12`), `at` is when it started waiting, `tag` is the row's kind tag,
  `title` is one line of inline Markdown, and `pane` is the reading pane's content below the title, its buttons
  included. A provider that throws is left out behind its inline error card.

What waits on the user is every open question, provided item, notice and failure owned by the user, and the user's own
to-dos. That is the count on the sidebar row, the surface's tab badge and the app icon. @ultimate's to-dos and
failures it was told of show only under their filter.

## Agents

`todo {action: 'add', text, owner} | {action: 'done', id} | {action: 'update', id, text} | {action: 'list'}` belongs
to @ultimate. It is deferred and named in `agents/ultimate.md`, and any other caller is refused. A coordinator that
wants something on the list asks @ultimate. `update` rewrites an open to-do's text in place.

The input that starts @ultimate's next run goes in after a `todos.note` entry when the open to-dos are news to it. Each
context (a new conversation or thread, or what follows a compaction or reset) gets the whole list once: its open to-dos
and the user's, by id. After that a note holds only what changed: added and reworded to-dos, `Done:` with the ids of
closed ones, and how many are open (`No to-dos are open.` once the last one is ticked). `todos.seen` keeps, per
conversation, the list last told and the context it was told in. The note is never part of the system prompt, so the
prompt cache holds.

Another project's @ultimate reads this inbox with codemode `ultimate.doc('todos', 1, { project })` (see
[codemode](../codemode/README.md#other-projects)) and asks this project's @ultimate to add a to-do with
`message {to: 'project:<name>'}`.

## Surface

- **Filter** (a segmented control, `ext.board.filter`, named before the rename and kept so the stored filter holds): For you (what waits on the user,
  notices and failed runs included), Questions, To-dos, each with its count; a filter stored under an older name shows For you. Under it, **Add a to-do…** with an owner switch (you or @ultimate).
- **List**: one row per item, with the asking branch's `#id` as the sidebar draws it and a kind tag (`question`,
  `preview` when a question links a local preview, `to-do`, `notice`, `failure`, or a provider's tag). The title is
  the message's bold lead or first line, or the item's text, as plain text. Each row also shows the first question
  as the gist and how long it has waited, amber past an hour.
- **Reading pane** for the selected item: the title with inline Markdown and working links, then the rest of the text
  (messages' `Body`) and its forwarded images. A question also gets **Open preview** when it links one, **Send to
  @ultimate** (except when `@ultimate` asked it), **Open in branch #id**, and the answer card itself (messages'
  `Answers`). An inbox item gets **Done** (to-do) or **Dismiss** (notice, failure) and **Send to @ultimate**, which
  prefills `@ultimate`'s composer with a reference to the item, switches to `@ultimate`, and focuses the composer without
  starting a thread; a to-do also renders any `TodoActions` providers (such as Threads' **Ask in a thread** / **Work in
  a thread**). Items stay open until ticked, dismissed, answered, or settled.
- **Keys** (desktop): `j`/`k` move the selection, `⇧O` opens the branch, and the answer card's own keys answer the
  shown question.
- **Phone**: the list full width; a tap shows the item full screen with a back arrow.
- **History**: below the open work, also when there is none, three folded sections, newest closed first: **Answered
  questions** (each row shows the answer), **Completed to-dos** and **Dismissed items**. They follow the filter;
  @ultimate's completed to-dos show only under To-dos, its failures nowhere. An item opens read-only in the reading
  pane, the answer above the original message. Replaced questions and those closed with their branch are left out, and
  provided items leave no history. The history is recent only: what the Messages log (300 messages) and the 50 done
  items still hold. The history selection and open sections belong to the page, so reading never moves
  `ext.board.selected`; `j`/`k` return to the open item, and `inbox:open` leaves the history.
- **Zero**: "Nothing waits on you" (or the filter's own words) and **Back to @ultimate**.

The durable UI key `ext.board.selected` holds `{ key, at, open }`. When its entry leaves, the selection moves to the
next one by age, so a newer arrival never takes its place. `?inbox=<key>` on load, and the `inbox:open {key}` event
at runtime (a push notification's tap), open the surface at that entry. A plain number is a question's message id.
A question's key is `message:<id>`, an inbox item's `<kind>:<id>`. A link to a question switches the filter to Questions, and
`inbox:open {filter}` (⌘K Show open questions) sets the filter alone.

## Elsewhere

- **Card links**: "card 125", "card #125" or "message 125" in any transcript link to that message when it went to
  the user (`card-link.solid.tsx`): a waiting card opens here, a settled one in the branch that asked it.
- **Sidebar**: a row under @ultimate's (`sidebar.under-ultimate`), amber `Inbox · N · oldest 2h` while items wait.
- ⌘K **Open the inbox** and **Show open questions**.
- **App icon**: an installed app shows the count as a badge (`navigator.setAppBadge`), cleared at zero.

## Actions

- `add { text, owner, key? }` → the new to-do. A `key` (at most 200 characters) seen among the newest 500 returns the
  to-do it first filed instead of adding a second, so a retry after a timeout files once.
- `done { id }` → the item, ticked (a to-do) or dismissed (a notice or failure).
