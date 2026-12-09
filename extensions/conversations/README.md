What each conversation is about: titles, summaries, features and reply summaries, the overview the sidebar reads,
context usage, and concluding and resuming conversations. Several branches run at once as separate agents; lineage
roots keep their shared context without running turns.

A [summary model](#summary-model) gives top-level conversations titles and sidebar summaries and describes each final
reply, without changing the main agent. `setAutomaticSummaries(tx, id, false)` on the service turns a conversation's
automatic summaries off: no summary task is scheduled, one already admitted settles without writing, and its title
stays as set. Explicit `askSummaryModel` calls are unaffected. Standing agents and landers are off (their `@name`
titles stay fixed), side chats are off, and so is every conversation a definition with `summaries: false` configures
(see the [subagents README](../subagents/README.md)).

## Browser

The sidebar lives in the [sidebar](../sidebar/README.md) extension, which reads this extension's overview, titles and
actions. `points.web.ts` declares the points it renders for optional extensions: `conversations.phase` (a working
conversation's phase), `conversations.task` and `conversations.task-chip` (the plan task a child works on),
`conversations.epic` (the epic its coordinator works itself) and `conversations.unsummarized`.

It provides the core's `ComposerPlaceholder` (an idle standing agent's composer reads "Message <title>…") and
`EmptyTranscript` (before its first message, a standing agent's transcript shows its mark, title and `@name`), both in
`standing.solid.tsx`.

## Documents and events

- `conversations.context` (`ContextDoc`): per conversation `tokens`, the model's `window`, `percent` and `estimated`.
  Answers measure prompt tokens (input plus cache reads and writes); after compaction or a reset it estimates the next
  request until another answer. `at` is Unix milliseconds, `entry` the source entry. A fork starts at `{ at: 0 }`
  rather than inheriting its parent's measurement. The status line reads it, so every browser shows the same number.
- `conversations.compacted` `{ conversation, entry, reason? }` (`Compacted`) for each compaction summary. Pi appends
  the summary with no hook in that commit, so a commit watcher emits the event in its own commit; a root document keeps
  the newest entry announced and each open catches up, so a stop in between delays the event instead of losing it.
  The same watcher raises a notice when a background or manual compaction fails.
- `ultimate.metadata`'s `inputTitle`, `inputAt` and `answerAt`, derived from committed history (`activity.ts`).
  Inputs are recognised with `isInput` (`lib/entries.shared.ts`): entries Pi Durable places from input submissions
  carry `input: true`, and `pi.user` counts too; user-role writes such as lineage notes do not.
- `ultimate.conversation-summaries` (`Summaries`): current summary, activity, their statuses (`pending`, `ready`,
  `stale`, `error`) and the exchange count.
- `ultimate.conversation-overview` on the root: one row per conversation with `runState` (`working`, `queued`,
  `answered`, `error`, `idle`), the exchange's input and answer ids, summary and activity. See
  [How status flows](#how-status-flows).
- `conversations.agent-marks` (`MarksDoc`) on the root: each standing agent's `title`, `icon` and `tint` from its
  definition, which `AgentMark` draws.
- `conversations.concluded` `{ conversations, by }` (`Concluded`): emitted in the commit that concludes conversations
  (the Conclude action, a landing, a side chat ending), with their owned descendants and `by` the caller, `landing` or
  `user`. It records the conclusion only: the Conclude action then stops sessions, tasks and previews and asks for
  checkouts to be released, which may keep some.

## Prompt

The `conversations` section goes to every top-level conversation. It says other conversations are separate agents
and points to codemode's `ultimate.conversations()`, `ultimate.entries(id)` and `ultimate.projects()`. It lists no
conversations: every system prompt change costs the prompt cache, and a list would change with every branch start,
conclude and retitle.

## Actions

Called from the browser with `api.action`, or from codemode with `tools.action({extension: 'conversations', …})`.

- `conclude {ids}`: refuses the whole call for unknown ids, subagents, listed roots and standing agents (marked by the
  service's `setStanding`, never by label or title). It adds the ids to `ext.conversations.concluded` in one
  transaction. Then, holding the tree's external harness sessions stopped (`conversations.external-sessions`) until
  cleanup ends, it stops them: `abort({ background: true })` ends every task they own, subagents included, and
  withdraws queued inputs, unless an agent concludes its own tree, since it would wait for itself. It then stops the
  tree's previews (`conversations.previews` point, instance provides it) and frees checkouts
  (`conversations.release`, workspaces provides it; unlanded or uncommitted work is kept). Returns
  `{ concluded, stopped, previews, kept }`. An agent's call (one with a `conversationId`) checks every id as above,
  then leaves open every id whose tree still has a question to the user open, read through the
  `conversations.open-asks` point (messages provides it), and concludes the rest: `refused: [{ id, message, text,
  reason }]` names each with its oldest open question, so the question stays in the Inbox and the branch stays open
  (a later chapter change carries both, as dream's seed does for open work). To conclude it anyway, @ultimate closes
  the question first (`messages settle {messageId, text, dismiss: true}`). The user's own Conclude is not refused,
  nor are the automatic concludes below, which call `concludeIn` directly.
  Processes started by hand (`nohup`, `systemd-run`) keep running. Only this
  action stops work: the automatic conclude of a landed branch or an ended side chat calls `concludeIn` once the
  conversation is idle, and a finished script automation concludes its watcher in the commit that records the
  finish, even mid-turn.
- `resume {ids}`: removes the ids and their concluded ancestors from the list; returns `{ resumed }`. The next input
  recreates a released checkout.
- `rename {id, title}`: collapses whitespace, trims and cuts to 160 characters. A nonblank title takes manual ownership;
  a blank one removes it, so automatic titles resume.
- `activity {ids}` → `{ [id]: { turns, calls, cost, lastAt? } }` for the sidebar's in-flight rows: the conversation's
  own inputs and tool calls (not inherited history) and its spend from `pi.usage`.
- `summaries {id}`: the summaries recorded by intent, spawn and reply entries, newest first, at most 50, led by the
  current one when no entry recorded it.
- `summaryModel` and `setSummaryModel`, below.

## Service

`ConversationsApi` (`api.ts`): `subject(id)` (current title, summary and feature, which workspaces snapshots at
submit), `concluded(caller)`, `concludeIn(tx, ids, by)`, `setStanding`, `setAutomaticSummaries`, `requestSummary`,
`askSummaryModel`, `generatedTitle(tx, id, title)` (marks an intent title as generated so a summary may replace it) and
`submitAfter(tx, to, draft)`, which submits `draft` right after the commit, for commits that cannot `admit` it
themselves: one that creates `to`, or a reactor's commit that holds no handle of `to`; the input keeps `to` busy until
it is admitted. The extension points
`conversations.trees` (`rootOf`, `branchOf`, `abstract`; lineage) and `conversations.release` (workspaces) keep this
extension free of both.

## Automatic summaries

Four triggers ask the summary model through `requestSummary(tx, host, id, request)` (`summary.ts`):

- **Intent:** `GenerationTask.beforeRequest`, on a top-level conversation's first input before any reply (own entries
  only, not inherited fork history), asks for a title and intent summary before the main request. A durable flag stops
  retries and recovery from asking again; established conversations are never backfilled. It describes the requested
  goal and may publish while the agent works. Accepted, it appends `conversations.intent-summarized`.
- **Steer:** the same hook asks again when input from the user or another agent (`pi.user`, `board.message`) joined a
  running run, describing the goal as the new instructions change it. A subagent report asks nothing.
- **Spawn:** a successful subagent start refreshes the parent's title and summary in the creation transaction, from
  recent text plus the agent and task. Failed starts, messages and waits do not.
- **Reply:** `GenerationTask.onYield` schedules a background task that waits for generation to settle and counts an
  exchange only when an input submission completed with that answer. It describes the reply in one `activity` line
  (subagents too) and, for top-level conversations, refreshes title and summary. For a top-level branch in a lineage
  tree it also writes the abstract (Ask, Diverged, State, Areas, Open; at most 1200 characters) through
  `conversations.trees`' `abstract`, in the same transaction.

The request reads the original request (kept even after compaction), recent user and assistant text and the previous
summary and feature; not tools, images or thinking. It times out after 60 seconds. Newer input, a reset or a
superseding request makes a held result stale; compaction does not. The model judges nothing: whether a conversation
waits, is done or failed comes from committed records (messages' `conversationState`).

Each request also labels the conversation with a 1–3 word feature, kept unless the work clearly moves on, because tags
group landings in the sidebar. Titles name the goal, not the latest step. The model may name an untitled conversation
or replace its own last generated title; API titles, renames and creator labels are kept.

The task saves the provider response before parsing it and accounts its usage even for stale or invalid results; a
replayed response is not counted again. A failed request keeps the last summary and retries on the next reply.

## How status flows

Every displayed status traces back to committed records; documents are projections that can be rebuilt at any time,
and no process-local state decides what a row shows.

```text
GenerationTask hooks ─▶ conversations.summary task ─▶ entries + Summaries doc ─┐
 (beforeRequest, onYield)   (byTaskId on its entries)                          ├─▶ Overview doc ─▶ sidebar
input submission (done/unanswered) · pi.live · pi.inbox · pi.reset ────────────┘
```

- **Exchange:** the input submission placed last, read with the host's `scanSubmissions`. A newer steer can be placed
  before an older queued follow-up, so the scan reads a bounded window past the first one. `done` is `answered`;
  `unanswered` is `error`, unless the user aborted it or a reset ended it. A `pi.reset` ends the exchange; compaction
  does not.
- **Run state:** `pi.live.run` is `working`; a user item in `pi.inbox` is `queued`.
- **Summary outcomes** are entries appended in the commit that settles the task (each with `byTaskId`), none in the
  model context: `conversations.assessed` `{ inputId, answerId, activity, summary?, model?, at }`,
  `conversations.summary-discarded` `{ reason: 'stale' | 'error', cause, model?, at }`,
  `conversations.title-changed`, `conversations.feature-changed` (not for the first tag),
  `conversations.intent-summarized` and `conversations.summarized`, each `{ …, model?, at }`. The transcript shows
  the last four as one quiet line with the local time. `model` is the `provider/model` the response names.

### Open

Overview, activity and context are projections (`projection.ts`): a commit watcher names the conversations a change
touches and reconciles them in batches. A clean close stores the newest entry seen in `conversations.projected`, so
the next open reconciles only what can have changed: conversations outside concluded trees, those with newer entries,
and what each projection finds stale. Without that mark (a crash, a failed reconcile) and on a same-process reload,
open reconciles everything. It never blocks startup.

## Summary model

`summaryModel` in `~/.ultimate/settings.json` or the project's `.ultimate/settings.json` (project wins) names the model
as `provider/id[:thinking]`, thinking clamped to what the model supports (medium when omitted). Unset, it is the model
of the summaries family (by default the tiny family's `openai-codex/gpt-6-luna:low`); when that default has no login
here it falls back to another logged-in model with a notice. It is read for each request, so changes apply without a
restart; a task stores the resolved model in its memo, so a resumed task asks the same one. A malformed value shows one
notice and turns summaries off; an explicitly set model without a login skips quietly.

`summary-model-ref.shared.ts` parses the value for both server and browser: only a recognised final thinking level is
stripped, so ids may contain colons (`x-ai/grok-4.3:batch:high`).

The "Summary model…" command opens a picker of logged-in models with the effective value and its source. It writes
only the user file, never the project's tracked settings; while project settings decide the model it says so and
disables picking.

- `summaryModel` → `{ value, source: 'default' | 'user' | 'project', default, path? }`; `path` is the project file
  when it decides.
- `setSummaryModel {value}`: a `provider/id[:thinking]` string or `null`; refused while a project setting applies.
  Written through `lib/settings.ts`'s atomic writer.
