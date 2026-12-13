The Inbox: everything that waits on the user, oldest first, answered in place. It is the first tab after Agent (surface id `board`, kept so a stored surface choice still opens it). Core tier.

## Items

- **Questions** stay on their message in the Messages log (`ask`'s delivery and its guarantees are all Messages'). The
  inbox indexes the open ones, live and never copied. A question stops waiting the moment it is answered, dismissed,
  replaced or closed, wherever that happened. Recent dismissals stay reachable under Dismissed.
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
  `provide(InboxItems, () => items)`, where `items` is an accessor of `{ key, at, conversation?, tag, title, gist?, pane, quiet? }[]`.
  `key` is unique across providers (`shell:12`), `at` is when it started waiting, `tag` is the row's kind tag,
  `title` is one line of inline Markdown, and `pane` is the reading pane's content below the title, its buttons
  included. Set `quiet: true` to put an item under Older without counting it as waiting (for example, an unread
  answer older than 3 days). A provider that throws is left out behind its inline error card.
- **Other sources**: another place's questions and items (another Ultimate instance, say) show here as if they
  were local, drawn by the same rows, reading pane, `OwnCard` and answer card, with only the transport plugged in. An
  extension provides the `InboxSources` point (`inbox.sources`): `provide(InboxSources, () => sources)`, each
  `{ key, label, offline?, urgent?, messages, items, titles, open, answer, dismiss, done, ask }` (`points.web.ts`). Its
  entries' keys are `<key>/message:<id>` and `<key>/<kind>:<id>`. The answer card sends through `answer` and
  `dismiss` (messages' `MessageSource` context), Done and Dismiss call `done`, and `open({ conversation?, key? })`
  gives the URL of that place in its own app, or undefined when this page cannot reach it. **Ask <label>'s @ultimate**
  (on a to-do, and about a question) sends a pointer (the to-do's id and text, or the message id, asker and its
  questions) through `ask`, which types it into that source's own @ultimate, and once it answers goes to that conversation in this window (Back
  returns; a mod-click opens it in a new tab instead); local entries ask the local @ultimate. What reads this page's own
  data stays out: `MessageExtras` (ShowMe's row) is not shown, forwarded images become a line "N images · Open in
  <label>", and a message whose shape this build does not know (a question kind outside the known set, no usable text)
  shows as its text with **Open in <label> to answer**. An `offline` source's entries are read-only. Sources can
  include dismissed questions and their user replies in `messages`, and dismissed notices and failures in `items`.

What waits on the user is every open question, non-quiet provided item, notice and failure owned by the user, and the user's own
to-dos, from every source alike. That is the count on the sidebar row, the surface's tab badge and the app icon. @ultimate's to-dos and
failures it was told of show only under their filter.

## Agents

`todo {action: 'add', text, owner} | {action: 'done', id} | {action: 'update', id, text} | {action: 'list'}` belongs
to @ultimate. It is deferred and named in `agents/ultimate.md`, and any other caller is refused. A coordinator that
wants something on the list asks @ultimate. `update` rewrites an open to-do's text in place.

Whenever the open to-do list has changed since @ultimate last heard it, the input that starts its next run goes in
after a `todos.note` entry listing its open to-dos and the user's, by id (`No to-dos are open.` once the last one is
ticked). The note is never part of the system prompt, so the prompt cache holds.

Another project's @ultimate reads this inbox with codemode `ultimate.doc('todos', 1, { project })` (see
[codemode](../codemode/README.md#other-projects)) and asks this project's @ultimate to add a to-do with
`message {to: 'project:<name>'}`.

## Surface

- **Filter** (a segmented control, `ext.board.filter`, named before the rename and kept so the stored filter holds): For you (what waits on the user,
  notices and failed runs included), Questions, To-dos, each with its count; a filter stored under an older name shows For you. Under it, **Add a to-do…** with an owner switch (you or @ultimate).
- **Order**: urgent entries first (a question asked with `urgent`, or anything from a source marked `urgent`), oldest
  first among them, then the rest oldest first. Urgent rows and panes carry an urgent mark in the destructive tone.
- **List**: one row per item, with the asking branch's `#id` as the sidebar draws it (for a source: its label, the
  conversation's title from `titles` and `#id`; dimmed with "offline" while it is offline) and a kind tag (`question`,
  `preview` when a question links a local preview, `to-do`, `notice`, `failure`, or a provider's tag). The title is
  the message's bold lead or first line, or the item's text, as plain text. Each row also shows the first question
  as the gist and how long it has waited, amber past an hour.
- **Older · N** and **Dismissed · N** sit below the waiting list, even when it is empty, and follow the current
  filter without adding to its count. Older holds quiet provided items under For you. Dismissed holds the last
  14 days of dismissed questions, notices and failures, newest dismissal first; ticked to-dos are not included.
  A question uses the user's reply time (or its own time if no reply is available); a notice or failure uses `done`.
- **Reading pane** for the selected item: the title with inline Markdown and working links, then the rest of the text
  (messages' `Body`) and its forwarded images. A question also gets **Open preview** when it links one, **Open in
  branch #id**, and the answer card itself (messages' `Answers`). An inbox item
  gets **Done** (to-do) or **Dismiss** (notice, failure); a to-do also gets ▶ **Ask @ultimate to help** or
  **Have @ultimate work on it**, which sends @ultimate `Help me with to-do #<id>: …` or `Work on to-do #<id>: …` and
  opens its conversation. A source's entry names it: **Open in <label> #id** links to its own app in this window,
  like the projects rail (mod-click or middle-click for a new tab; disabled, with a tooltip, when unreachable), its to-dos read `Work on <label>'s to-do #<id>: …`, and its questions add **Ask
  @ultimate about it**, which sends `About <label>'s question (message <id> from #<conversation>): <title>`.
  Dismissed entries show their text and any branch or source link, without answer or item actions.
- **Keys** (desktop): `j`/`k` move through visible rows, including open groups, `⇧O` opens the branch, and the answer card's own keys answer the
  shown question.
- **Phone**: the list full width; a tap shows the item full screen with a back arrow.
- **Zero**: "Nothing waits on you" (or the filter's own words), the questions answered or dismissed today, and
  **Back to @ultimate**.

The durable UI keys `ext.board.older` and `ext.board.dismissed` hold whether each group is open (both default to
`false`). `ext.board.selected` holds `{ key, at, open }`. When its entry leaves, the selection moves to the
next one in list order, so a newer arrival never takes its place. `?inbox=<key>` on load, and the `inbox:open {key}` event
at runtime (a push notification's tap), open the surface at that entry and expand its group if needed. A plain number is a question's message id.
A question's key is `message:<id>`, an inbox item's `<kind>:<id>`, a source's entries prefix them with `<source key>/`
(`?inbox=career%2Fmessage%3A12`). A link to a question, a source's included, switches the filter to Questions, and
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
