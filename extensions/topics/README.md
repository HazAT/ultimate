Reconcile: @ultimate and its threads keep their own context light. Instead of compacting, the agent rewrites its
context itself with a brief that cites where every claim came from, a map of what happened, and optional suggestions
that reach @ultimate's main conversation. Nothing is lost: every cited entry can be reopened raw.

Off by default; a project turns it on with `extensions.enable: ["topics"]`. An experiment: expect it to change.

## When it reconciles

Only @ultimate and its threads (`Thread.root` is @ultimate) reconcile. A `topics.reconcile` input, "not from the user",
asks for it:

- **Idle**: after each answer, `topics.idle-reconcile` sleeps until shortly before the one-hour prompt cache expires.
  If that answer is still the newest, nothing runs and the context is over 60k tokens, it sends the input while the
  cache is still warm (`reason: 'idle'`).
- **Full**: a `beforeCompact` hook (order -1, ahead of lineage's) declines the background threshold compaction and
  sends the input instead (`reason: 'full'`), once per context head. A blocking or overflow compaction still runs as
  the safety net. The overlay `agents/ultimate.md` denies `compact`, so the compaction nudge stays quiet.

## The reconcile tool

`reconcile {context, map, suggestions?}`. `map` is a list of `{subject, refs}` with `#conversation/entry` or
`#conversation` refs; `suggestions` are `{kind: 'memory' | 'project', text, refs?}`. Before anything changes, every
ref in the map, the suggestions and the brief's `#id/entry` mentions must exist; otherwise the call fails with the
missing ids and how to find real ones. Then it returns Pi's `handoff` control: the context restarts from the brief, the
map, and how to reopen raw context (read with `ultimate.entries`, or fork a thread of @ultimate at a cited entry with
`threads` `start {source, at, text}`, about $2 of cache writes). Suggestions are placed in @ultimate's main
conversation as a `topics.suggestions` entry without waking it.

## UI

The `pi.reset` a reconcile writes renders as a "reconciled · N subjects" divider; it opens to the map (read from the
`reconcile` call before it) and the brief. The reconcile input renders as a quiet divider. Suggestions render as a card
in main, one row per suggestion with an "act on it" button that asks @ultimate to act on it.
