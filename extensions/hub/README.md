The hub gathers open questions and user to-dos from other Ultimate instances, and unread answers from every instance, into this Inbox live.

Each project stays the source of truth: the hub keeps its lists in memory only, as each instance streams them, and
sends every answer, dismissal, tick or seen mark back to the instance that owns the item. `server.ts` keeps the lists; the
browser facet (`web.solid.tsx`) shows them in the built-in Inbox and in a status-line chip.

## Activation

A built-in that ships off: the project that gathers everything turns it on in its `.ultimate/settings.json` with
`"extensions": { "enable": ["hub"] }`. It requires `projects`, which lists the running instances, and uses `push`
when that is on. Once enabled it loads in every server of that project, previews of worktrees included, but runs only in
the project's own default home (`host.home === projectHome(projectRoot, userHome)`); anywhere else it is inert: no
connections, no pushes, and `sources` returns empty lists.

## Data flow

1. **Discovery**: `projects/list` every 10 s and at each open. Every instance but this one is a source, keyed by its
   project name, or `name@machine` on another machine. A source stays known after discovery stops listing it, so its
   last lists remain visible. This instance also has a stream, used only for unread answers.
2. **Liveness**: one event stream per source, `GET <url>/api/events` with the target's own `Origin`, then a subscription
   to conversation 1's `board` and `todos` documents. The hub keeps the latest snapshot of each, applies `docOps` as
   they come, and keeps the conversation summaries, UI state, task graph, overview, workspaces queue, background
   groups and pending work from every instance.
3. **What waits on the user**: open questions to the user from `board` (`openQuestion`), and `todos` items owned by the
   user and not done. The Inbox also gets the last 14 days of dismissed messages to the user and dismissed notices
   and failures.
4. **Unread answers**: a top-level conversation must have answered after the user's newest input and after any answers
   from branches started since that input. It and those branches must be settled. The instance's seen times decide
   whether the answer is unread. Answers older than three days go to Older and leave the Inbox after 14 days. The hub
   reads the question and, when there is no overview summary, the answer from history, caching their text by instance
   and entry. No push is sent for answers.
5. **Push**: after each change, a source's urgent entries are its open questions marked `urgent`, or every open
   question and user item when the source is always-urgent. Each new one goes to `PushApi.notify` (when Push is
   enabled) with the tag `<source>/message:<id>` or `<source>/<kind>:<id>`, the title `<label>: <asking conversation>`
   and the text's first line. When a pushed entry leaves (answered, dismissed, done) its notification is closed.
6. **State**: the `hub.state` document on the root conversation holds `urgent`, the always-urgent source keys, and
   `pushed`, the newest 500 tags already pushed, so a restart or reconnect never pushes an entry twice.

## Actions

| Action    | Arguments                                       | Result                                                                                   |
| --------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `sources` | none                                            | `{ sources, answers }`, other sources and unread answers from every instance (`refs.ts`) |
| `answer`  | `{ source, messageId, answers?, note?, text? }` | that instance's `messages/answer` result, `{ id }`                                       |
| `dismiss` | `{ source, messageId }`                         | that instance's `messages/dismiss` result, `{ id }`                                      |
| `done`    | `{ source, id }`                                | that instance's `inbox/done` result, the item                                            |
| `seen`    | `{ source?, conversation, at }`                 | marks an answer seen on its owning instance                                              |
| `ask`     | `{ source, text }`                              | `{ conversation }`, the instance's @ultimate                                             |
| `urgent`  | `{ source, urgent }`                            | `{ urgent }`; sets whether every entry of `source` pushes                                |

`answer`, `dismiss`, `done` and `seen` forward the call with `postAction` from `lib/remote.ts`, marked as the person's; the
change comes back through the stream. `ask` reads the instance's `subagents/standing` @ultimate the same way and
submits `text` to it as the person's typed input, queued behind a running turn. Every action but `sources` refuses an
agent caller.

## Browser

- **Inbox provider** (`sources.web.ts`): provides the Inbox's `InboxSources` point, one `InboxSource` per source, from
  one shared `sources` read on the root conversation, polled every 500 ms on the server and pushed only on change. The
  Inbox draws their entries (`<source>/message:<id>`, `<source>/<kind>:<id>`) with its own rows, reading pane and answer
  card; `answer`, `dismiss`, `done` and `ask` call this extension's actions of the same names. `open` links into the
  instance's own app: `/?inbox=<local key>` (`message%3A12`) for an entry, else `/?conversation=<id>`. Its base is the
  source's `url` on a loopback page or for another machine; on a page opened over the tailnet it is
  `https://<page host>:<tailnetPort>`, and no link when the source has no `tailnetPort`.
- **Answers** (`web.solid.tsx`, `answer.solid.tsx`): provides `InboxItems` from the same shared read. The reading pane
  shows the summary, the question and when it answered. **Open in <project>** opens the conversation here or uses
  the same link as remote questions; **Got it** marks the displayed answer seen on the owning instance.
- **Chip** (`chip.solid.tsx`, `statusline.right`): `N projects`, with an amber `· K offline` while some are offline;
  nothing while there are no sources, so it never shows outside the project's own home. Its popover lists each source
  with its machine, live or since when offline, its open count and an **Always urgent** switch (`urgent`), which asks
  a person before an agent may flip it (`data-agent-confirm`).

## Failure and offline

An error, a closed stream or a stream silent for two heartbeats (30 s) marks the source `offline: { since }`. Its last
lists stay, read-only: an action on it fails with a message saying since when it is offline. The hub reconnects with
backoff (1 s doubling to 60 s), and at once when discovery lists the source again after dropping it or at a new URL.
A reconnect or a hub restart starts from fresh snapshots, so nothing is replayed. Notifications only close for a
source whose lists this process has read, so a source still connecting never closes what it pushed. A failed
discovery or push becomes a notice.

## Security

The streams and actions reach this machine's instances over loopback, which they trust with a matching `Origin`, and
other machines' instances through their Tailscale address, which admits the user's tailnet login as for
`lib/remote.ts`. Every mutating action refuses callers that are not the person (`ctx.by.source !== 'person'`): an
agent that wants another project's item settled messages that project's @ultimate instead.
