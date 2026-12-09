Durable schedules, domain events and context thresholds that wake subscribed conversations. One `automation` tool and
one session ledger; requires core `subagents`, `workspaces` and `conversations`. A fire only wakes: what the subscriber
does with it is its own run.

## Triggers

Exactly one per automation:

- **Schedule.** `cron "0 9 * * 1-5" Europe/Vienna`: five fields (minute, hour, day of month, month, weekday) with
  numbers, lists, ranges and steps; Sunday is 0 or 7; the timezone defaults to the machine's. `at
  2026-12-01T09:00:00Z` or `in 30m` / `2h` / `1d` fires once, then disables (prefer explicit ISO offsets). `every 15m`
  is an elapsed interval of at least one second (units s, m, h, d). A scheduler task sleeps until the persisted
  `nextAt`, so an overdue fire runs once after a restart. Editing other fields keeps the next fire time; resuming a
  spent one-shot is refused until its time is updated.
- **Event.** `event: {name, where?, once?}` fires for matching domain events after creation or resume. `automation
  events` lists the supported names and filter fields. `where` compares top-level data with strict equality; a value
  `@name` stands for that standing agent's conversation when the event comes, so `conversations.compacted where
  conversation=@ultimate` follows @ultimate's current conversation, and `#12` stands for 12. `once: true` disables it
  after its first fire. `conversations.answered {conversation, entry}` (one per run that ends with a final answer) is
  how an agent hears when another conversation finishes: `{name: 'conversations.answered', where: {conversation: 12},
  once: true}`; it requires `where.conversation` and `once`, so an answer never wakes in a loop.
- **Context.** `condition: {metric: 'context', of: '@name' | '#id', above: 80}` fires when the conversation's context
  crosses `above`, then re-arms only after it drops below `above - 10`. The built-in `compaction-nudge` (setting
  `compaction.nudge`, `docs/settings.md`) uses `of: '*'`: every conversation that can call `compact` gets the nudge
  line written into its context once per crossing, re-armed once it drops below the line, as a compaction normally
  makes it.

## Action

A fire wakes each subscriber with an `automations.fired` input `{id, name, text}` (a follow-up when busy) and emits the
`automations.fired` event `{id, text, fire}`. A subscriber is `#12` or a standing agent's `@name`, resolved at delivery,
so `@ultimate` follows its current conversation; the lander is never woken. A subscriber that is a branch is told where
its final answer goes and that an empty answer sends nothing, so a monitor with nothing to report ends its turn
quietly.

## Built-ins

A feature keeps its own automation in place with `AutomationsApi.ensure(tx, def)`: `def.key` is the automation's id,
and the record is made or brought in line with `def` in the caller's transaction. Without `enabled` it keeps the user's
pause; a deleted one comes back the next time its feature ensures it. At open, automations itself ensures:

- `cleanup`: every 14 days, wakes @ultimate to offer archiving old conversations (`agents/ultimate.md`).
- `night-watch`: every 30 minutes, created paused; @ultimate resumes it when it works overnight without a goal.
- `compaction-nudge`: from the `compaction.nudge` setting; `false` removes it.

Goal keeps `goal-reminder-<n>` on while @ultimate's hands-off goal runs (`extensions/goal/README.md`).

At open, records of kinds main once had (scripts, prompt runs, idle waits, records a feature made by `key`) are
removed with one notice naming them.

## Tool

`automation` is replay-safe and takes `events`, `list`, `create`, `update`, `pause`, `resume`, `run`, `delete`.

- `create {name, schedule|event|condition, subscribers?}`; without `subscribers` it wakes the caller. New ids are
  `A<n>`.
- `update {id, name?, schedule|event|condition?, subscribers?}`; `subscribers` replaces the whole list.
- `pause` / `resume`; `run` fires now; `delete`.

Its receipt and `list` give each scheduled automation's next fire in UTC and from now
(`next: 2026-11-20T13:00:00Z, in 18h`), so a wrong day shows at once. The prompt lists enabled automations.

## Service and browser API

`AutomationsApi` (`api.ts`, token `automations`, core tier): `ensure` and `remove` by key in a transaction, `read(tx,
id)`, and `trigger` / `matched` for owners of event triggers (update, cloud).

`POST /api/extensions/automations/actions/<operation>` with `{args}` returns `{result}` for each tool operation;
`list` is a poll action and adds each automation's `trigger` in words.

## UI

- **Automations tab** in the right panel (palette "Show automations", or an `automation` call's chip): one row per
  automation with its name, trigger, next and last fire, Delete and an enable switch.
- **Settings → Compaction** (palette "Compaction nudge…"): the nudge as a slider with an off switch. It calls the
  user-only `setNudge { percent }` action, which writes `compaction.nudge` to `~/.ultimate/settings.json` and ensures
  or removes the `compaction-nudge` automation at once; a project's own `compaction.nudge` still wins, and the
  section says so.
- **Transcript:** the `automation` call and the `automations.fired` input render as folding cards.
- **Waits:** the `WaitTimers` point gives the sidebar each branch's next one-shot timer (`at`/`in`); recurring schedules are not waits.
