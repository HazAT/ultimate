Topics group @ultimate's work by subject: each topic is a long-lived thread of @ultimate on a board of its own, kept current in the background.

Off by default; a project turns it on with `extensions.enable: ["topics"]`. Slice 1 of an experiment: expect it to change.

## Model

- One `topics` document on conversation 1: `{ kinds, topics }`. `kinds` starts as feature, idea, bug, brainstorm,
  experiment and tabled; a new kind passed to `create` or `update` is added as data. Each topic has a `name`, `kind`,
  `kindHistory` (each earlier kind with when it changed), its `thread`, its `members`, a one-sentence `summary`, its
  `catchUp` note and `movedAt`.
- A topic points at conversations, never at entries: history never moves. Its `thread` is a thread of @ultimate
  (`threads.start` through `ThreadsApi.startIn`, label `topic`), so it keeps @ultimate's agent and prompt cache key.
  Branches started from the thread or from a member join `members` (`lineage.branched`).

## The thread's own handoff

A fork of @ultimate carries its whole history (often 240k tokens); waking it after its cache expired writes that
again. So on the thread's first input as a topic, a `topics.handoff-ask` note asks the agent to call `topic_handoff`
with its own handoff for the topic, written from the warm context in a turn that still reads main's cache. The tool
returns Pi's `handoff` control: the thread's context restarts from that text (a `pi.reset`), and the run continues
there. From then on it is an ordinary conversation that compacts as usual; it reads the conversation it came from with
`ultimate.entries` when it needs detail.

## Catch-up note and the maintainer

Reactors on `workspaces.landed`, `conversations.answered` (of members) and `lineage.branched` each queue a durable
`topics.refresh` task on the summary model. It writes only the topics document: the summary and a three-part
catch-up note (this topic, elsewhere, still open), never entries or messages, and it never wakes a thread. When the
thread next takes an input, a `topics.catchup` note is placed before it, only when the note is newer than the thread's
last answer and not shown yet.

## Board

The Topics surface lists topics grouped by kind with what moved this week; opening one shows its summary and catch-up
note above its thread. Topic threads stay out of the sidebar's thread rows (their label is `topic`, not `thread`).
