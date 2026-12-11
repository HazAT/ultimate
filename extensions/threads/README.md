A thread is an exact fork of a conversation with full history, for taking one question or idea further without
interrupting it. Only `@ultimate` and standing agents (`label: 'agent'`) can start new threads; coordinators,
`@lander`, subagents and threads cannot, while already-existing threads remain openable.

**Starting one.** The sticky **Start conversations in a thread** toggle above the composer (`Tab` switches it) stays
selected across sends and posts each message as the first message of a new thread, forked after the shown
conversation's last finished answer (`start {source, text, images?}`); an entry's **Thread** action forks after that
entry instead (`at`). `start` rejects sources whose metadata `label` is not `'agent'`. The source does not react. The
thread keeps the source's agent document
as of the fork (definition, model, thinking level, tools), so its first request starts with the source's last
request byte for byte and the provider's prompt cache hits. Its `conversations.thread` document (`Thread` in
conversations' `api.ts`) names its `source`, fork point `at`, the `root` it acts for, and a `summary` of the source before the fork that the summary model writes in the background (`threads.summary`) for
the thread's start card, alongside a short `feature` tag persisted into `OverviewDoc` and seeded onto branches started
from the thread so thread cards, sidebar rows and branches share the same tag and hue.

**What it is told.** A `threads.start` note right after the inherited history tells the agent it is now a thread of
its source and what that means; it comes after the shared prefix, so the cache still hits. @ultimate's definition
(`agents/ultimate.md`, "Threads") says how to work in one: brainstorm there, ask before starting a coordinator unless
the user said to, steer it from the thread, never relay to main by message.

**What it can do.** Everything its source can: a thread of @ultimate settles questions, writes memory, keeps to-dos,
messages other projects and starts branches, because those checks compare the conversation's `root`. Branches it
starts belong to it: their reports reach the thread while it is open. Closing (the panel's **X**, or Conclude)
concludes the thread; its branches report to its source from then on (`starterOf` and `board.route` follow a
concluded thread to its source at report time), and a branch's own input does not reopen it.

**Notes in the source.** The source gets a one-line `threads.note` per event, placed without waking it: a thread
started, it started a branch, a branch of it landed, it closed. They are the breadcrumbs main reads to know what its
threads are doing; the full story is in the thread.

**UI.** The source's transcript shows "N replies · title" under the entry a thread forked from ("replying…" while it
works, "· closed" once closed); it opens the thread in the right panel (`threads` panel, a sheet on a phone), with its
own transcript and composer and a header naming the thread, its source and the close X. An entry's **Thread** action
opens the panel on an empty draft forked there (`ComposerRedirect` with its own draft key) and starts the thread when
it is sent; on an entry that already has a thread it opens that one. The thread's transcript starts with the
"thread of #N" fork line and the thread start card at its `threads.start` entry, the Handoff card's thread variant
(`ThreadStartCard` in messages): the summary of the source before the fork, the system prompt, project memory, the
first message in full and the context at start. The sidebar lists open threads under their source's row (`UnderRow`);
a closed thread leaves it. `threads.note` entries render as one quiet line each in the source. Which thread or draft
is open is kept per source in UI state (`ext.threads.open`, `ext.threads.draft`).
