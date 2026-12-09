@ultimate is the project's context: one ongoing conversation that compacts itself and writes the project memory.
Branches fork it for one feature or fix.

## Concepts

- **Branches.** A branch forks a conversation at an entry as an ownerless conversation, optionally in its own
  worktree, and gets its prompt and images as its first input. The `branch` tool (messages) forks its caller at the
  entry before the assistant message that called it and starts the branch's context there with a `pi.reset`, so the
  branch begins from its handoff (the prompt) alone; the caller's history stays readable through the fork. The source
  gets a display-only `lineage.branched` marker.
  The branch's title is its starter's `title` (one line, at most 60 characters), kept like a rename, or the prompt's
  first 80 characters until its summary names it.
- **Old notes.** `lineage.note` entries from before `message {wake: false}` and answer
  automations replaced the `note` and `notify` tools still render as note cards (the `--note` theme token).
- **Prompt.** A branch is told its source, fork point and intent, and how to read any conversation with
  `ultimate.entries(id)` and `ultimate.search()`. Other conversations get no lineage section.
- **Compaction.** The `compact` tool compacts its caller's own context (not a subagent's) and wakes it once the
  summary is placed. Top-level conversations are summarized with their own model: @ultimate's summary keeps the idea,
  standing decisions, open work and each branch's id, intent, outcome and landed commits; a branch's focuses on its
  intent and progress. Subagents keep Pi's default.

## Project memory

`lineage.memory` on conversation 1, beside the other project-wide documents (`MemoryDoc` in `refs.ts`), holds up to 150 memories (`MEMORY_LIMIT`) by
slug (`^[a-z0-9][a-z0-9-]{0,47}$`): `{ kind: 'decision' | 'fact' | 'lesson' | 'archive', line, body, source?, updated }`,
`line` one line of at most 120 characters, `body` at most 2000 (10000 for `archive`), `source` a
`#<conversation>/<entry>` breadcrumb.

- **Writing.** Every write goes through `applyMemoryOps` (`memory.ts`) as an all-or-nothing batch of
  `{op:'add', slug, kind, line, body, source?}`, `{op:'update', slug, …}` and `{op:'delete', slug}`. The deferred
  `remember {ops}` tool is the standing `ultimate` agent's only (a branch could find it with `tool_search`).
  `forget {slug}` deletes one; `LineageApi.remember` serves other extensions.
- **Reading.** `memory {read?, query?}`, offered to every agent, returns the index, one
  `slug [kind] — line (updated YYYY-MM-DD)` per memory; with `read` (one slug or several) those memories' bodies and
  sources, an unknown slug answering with the index; with `query`, a topic or situation in plain words, the memories
  about it in full. `query` searches through the `lineage.memory-search` point, which recall provides with classify;
  without it, or when the search fails, `query` returns the index.
- **What earns a memory.** Only what a branch cannot learn from the code, docs, its instructions or the history and
  would get wrong without it: how the user likes to work, standing decisions with their reason, lessons from real
  incidents. Landings write no memory; @ultimate remembers by judgment, and prunes what no longer passes that test. An
  `archive` memory is the exception: a shelved feature's whole archive entry in its body (the `archive` skill), kept
  until the user drops the feature for good.

**Settings → Memory** (`MEMORY_SECTION` in `ui.solid.tsx`, opened from the brain button in the sidebar's project
block or ⌘K "Memory…"; collapsed, it reads `12 memories`) shows the memory grouped into Decisions, Facts, Lessons and Archived, newest first, with a filter and the count.
A row expands to its body and source; its trash icon calls `forget`. `useOpenMemory(slug?)` and `MemoryChip` open it on
one memory.

### Memory review

The first memories are written by @ultimate with `remember` when it reads the project on its first input. Later, a review branch @ultimate starts
reads the memory, @ultimate's history, old conversations, the code and `git log`, and fact-checks each memory: still
true, outdated (with evidence) or contradicted by a later decision. It proposes new ones with their source and date. It
never writes: it returns add, update and delete ops, each with a one-line reason, as a `Decisions:` block. @ultimate
weighs in, the review branch asks the user, and @ultimate applies the chosen ops with one `remember` batch.

## Actions

- `forget {slug}` (above).

## Service and events

`host.need(LineageApi)` (`api.ts`, with the `Branch` and `Memory` documents):

- `branch({ from, at, prompt, title?, images?, isolated?, model?, thinkingLevel?, deliver?, receipt? }, ctx)` →
  `{ id }`. `receipt: { taskId, callId }` makes it replay-safe. `deliver: false` leaves the first input to the caller
  (messages sends it as a one-way message; the branch's answer reaches the caller as its report).
- `historyBeforeCall(api, ctx)`: the entry before the assistant message whose tool call `api` runs.
- `remember(ops, ctx)` and `memories(ctx)`: one memory batch, and the memory.

The forking commit emits `lineage.branched` `{ id, from, at, intent, title? }` (`Branched` in `api.ts`).

## UI

The user talks to @ultimate in its own conversation (the first sidebar row; on phones, the top-bar button); it starts
coordinator branches. System lanes label a branch `branch · coordinator`. A coordinator branch's transcript starts with
a "forked from … starts fresh from the handoff below" line and messages' Handoff card (lineage hides its reset divider;
`handoffOf` in `ui.solid.tsx` tells which rows belong to it). Any other fork's line says "forked with full history".
The source shows "forked here" at the fork point.
