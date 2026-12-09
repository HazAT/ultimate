@ultimate is the project's context: one ongoing conversation that compacts itself and keeps the project memory.
Branches fork it for one feature or fix, notes carry news between conversations without waking them.

## Concepts

- **Branches.** A branch forks a conversation at an entry as an ownerless conversation, optionally in its own
  worktree, and gets its prompt and images as its first input. The `branch` tool (messages) forks its caller at the
  entry before the assistant message that called it, so a branch of @ultimate starts from @ultimate's latest
  compaction summary and everything since, then its task. The source gets a display-only `lineage.branched` marker.
  The branch's title is its starter's `title` (one line, at most 60 characters) or the prompt's first 80 characters
  until its summary names it.
- **Notes.** `note { to: id, text }` writes a `lineage.note` without waking the target; its model reads
  `Note from #N: …` with its next input. Note cards use the `--note` theme token.
- **Notify.** `notify { id, wake? }` waits until the target and its subagents are idle with a final answer written
  after the call (a run that ended in a tool call, an error or a stop does not count), then delivers `#id finished ·
  <title>` with its latest such answer (at most 1500 characters): as a follow-up (`lineage.finished`), or with
  `wake: false` as a note. An answer the target gave before the call is never sent. On the caller's own subagent or
  branch it sets up nothing; that child's reports reach the caller as usual. Calling again for the same id replaces the
  pending request. A concluded target is refused with an error pointing at `ultimate.entries(id)`; a target
  concluded while a notify waits settles it once with a note saying it was concluded without a new answer.
- **Prompt.** A branch is told its source, fork point and intent, and how to read any conversation with
  `ultimate.entries(id)` and `ultimate.search()`. Other conversations get no lineage section.
- **Compaction.** The `compact` tool compacts its caller's own context (not a subagent's) and wakes it once the
  summary is placed. Top-level conversations are summarized with their own model: @ultimate's summary keeps the idea,
  standing decisions, open work and each branch's id, intent, outcome and landed commits, since every branch starts
  from it; a branch's focuses on its intent and progress. Subagents keep Pi's default.

## Project memory

`lineage.memory` on @ultimate's conversation (`MemoryDoc` in `refs.ts`) holds up to 150 memories (`MEMORY_LIMIT`) by
slug (`^[a-z0-9][a-z0-9-]{0,47}$`): `{ kind: 'decision' | 'fact' | 'lesson' | 'archive', line, body, source?, updated }`,
`line` one line of at most 120 characters, `body` at most 2000 (10000 for `archive`), `source` a
`#<conversation>/<entry>` breadcrumb.

- **Writing.** Every write goes through `applyMemoryOps` (`memory.ts`) as an all-or-nothing batch of
  `{op:'add', slug, kind, line, body, source?}`, `{op:'update', slug, …}` and `{op:'delete', slug}`. The deferred
  `remember {ops}` tool is the standing `ultimate` agent's only (a branch could find it with `tool_search`). User-only
  `forget {slug}` deletes one; `LineageApi.remember` serves other extensions.
- **Reading.** `memory {read?, query?}`, offered to every agent, returns the index, one
  `slug [kind] — line (updated YYYY-MM-DD)` per memory; with `read` (one slug or several) those memories' bodies and
  sources, an unknown slug answering with the index; with `query`, a topic or situation in plain words, the memories
  about it in full. `query` searches through the `lineage.memory-search` point, which recall provides with classify;
  without it, or when the search fails, `query` returns the index.
- **Migration.** Older projects kept the memory on conversation 1. At open, and before any memory tool call,
  `migrateRootMemory` moves every memory there onto @ultimate in one transaction and empties #1's. A slug both hold
  with different content stops it with both untouched and an error naming the slug.
- **What earns a memory.** Only what a branch cannot learn from the code, docs, its instructions or the history and
  would get wrong without it: how the user likes to work, standing decisions with their reason, lessons from real
  incidents. Landings write no memory; @ultimate remembers by judgment, and prunes what no longer passes that test. An
  `archive` memory is the exception: a shelved feature's whole archive entry in its body (the `archive` skill), kept
  until the user drops the feature for good.

The **Memory** surface (`MEMORY_SURFACE` in `ui.solid.tsx`, opened from the brain button in the sidebar's project
block) shows the memory grouped into Decisions, Facts, Lessons and Archived, newest first, with a filter and the count.
A row expands to its body and source; its trash icon calls `forget`. `useOpenMemory(slug?)` and `MemoryChip` open it on
one memory.

### Memory review

The first memories are written by @ultimate during onboarding with `remember`. Later, a review branch @ultimate starts
reads the memory, @ultimate's history, old conversations, the code and `git log`, and fact-checks each memory: still
true, outdated (with evidence) or contradicted by a later decision. It proposes new ones with their source and date. It
never writes: it returns add, update and delete ops, each with a one-line reason, as a `Decisions:` block. @ultimate
weighs in, the review branch asks the user, and @ultimate applies the chosen ops with one `remember` batch.

## Actions

- `forget {slug}` (above), user-only.

## Service and events

`host.need(LineageApi)` (`api.ts`, with the `Branch` and `Memory` documents):

- `branch({ from, at, prompt, title?, images?, isolated?, model?, thinkingLevel?, deliver?, receipt? }, ctx)` →
  `{ id }`. `receipt: { taskId, callId }` makes it replay-safe. `deliver: false` leaves the first input to the caller
  (messages sends it as a one-way message; the branch's answer reaches the caller as its report).
- `historyBeforeCall(api, ctx)`: the entry before the assistant message whose tool call `api` runs.
- `leaveNote(to, text, source?)` writes without waking.
- `remember(ops, ctx)` and `memories(ctx)`: one memory batch, and the memory, on @ultimate.

The forking commit emits `lineage.branched` `{ id, from, at, intent, title? }` (`Branched` in `api.ts`); plan reads
`lineage.branch` (`Branch`, `{ from, at, intent }`) to empty an inherited plan.

## UI

The user talks to @ultimate in its own conversation (the first sidebar row; on phones, the top-bar button); it starts
coordinator branches. A branch's header and System lanes label it `branch · coordinator`. A fork's transcript starts
with a "forked from" line, and its source shows "forked here" at the fork point.
