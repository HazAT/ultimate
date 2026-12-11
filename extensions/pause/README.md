Pause the whole Ultimate host and continue it with Play. This is a soft pause: running work (a bash call, a model response) finishes on its own, nothing new starts after it, and messages you send meanwhile queue until Play. Nothing is killed and no stream is aborted.

## How it works

- **Pause** (`pause`) holds Pi Durable's task scheduler through the core's reason-counted `host.hold('pause')`. A running task invocation finishes its current phase and parks as `pending`; no task is reserved while the scheduler is held. Restart drains hold it separately with `'drain'`. Abort handlers still run, so Stop works while paused. `harness.inspect()` reports `scheduling: 'paused'`.
- The pause is stored in the root's `pause.state` document (`{ paused, since, runs, limit }`) and survives a restart: the `onOpen` callback holds the scheduler again before the server resumes scheduling.
- **Play** (`play`) leaves one note on each conversation that was mid-turn when paused and still has its run: a `pause.note` write ("Paused for 2h 14m; the run continued after Play."), placed at the run's next step. Its request ID is the pause's start, so a retried Play leaves no second note. Idle conversations get none. Then Play releases the `'pause'` hold. Pressing Play during an active drain clears pause without releasing the `'drain'` hold.
- `state` returns `{ paused, since, limit, running }` and uses `lib/active-tasks.ts`, shared with restart draining, to list the foreground tasks still running, each with its conversation, what it runs (`model response` or the tool's name) and when it started. Background waiters (subagent reporters, automation schedulers, Messages deliveries) never count.

## Rate limits

A model answer that is a rate limit Pi retries (HTTP 429, "rate limit", "too many requests": `lib/rate-limit.ts`) pauses the host by itself, the first time, whichever provider sent it. Quota, usage-limit and billing errors are on Pi's no-retry list: they end the run at once, so they fail as usual instead, with nothing for Play to continue. Retrying sooner only hits the limit again, so it stays paused until the user says so:

- The extension watches commits for assistant error entries. On the first rate-limited one it holds the scheduler at once, inside that commit's publication, before Pi's own retry backoff (2 s) can fire, then records the pause with `limit` (`{ provider, model, error, at, conversationId }`), also into a pause the user started. If that commit fails, it releases the hold only when no pause was already recorded, so work is never held without Play showing.
- Pi has already scheduled that generation's retry, so the run is not failed: it sleeps in its `retry` phase, held. Every other run parks at its next step; requests already in flight that get their own 429 park the same way and add no second pause.
- @ultimate gets one `pause.limit` card: the provider, the upstream message, where it first hit, and Play while this pause holds. It is a write of only kind and data, which Pi appends at once even while @ultimate's own run is held, and it starts no run; reopening a paused host writes it if a crash lost it. The models learn of the limit from the Play note on each held run: "Paused for 12m (claude-code rate limited claude-opus-5-5); the run continued after Play."
- When the limit hit a subagent whose parent is mid-turn, the parent gets one `pause.held` entry naming the child ("#468 hit anthropic’s rate limit · Ultimate paused until Play"): only kind and data, so it shows at once while the parent is held and wakes nobody. Its request ID is the child's run, so a Play that pauses again into the same limit adds none.
- Providers give no reset time to wait for, so it resumes after a grace period. **Play by itself** (`autoPlay {minutes}`, 1–1440, `null` off; the checkbox in the popover, on with 30 minutes by default) presses Play once, that many minutes after a rate limit paused the host. Turning it off is stored as `autoPlay: false`, so a host the user turned off stays off; unset means the default. The timer runs outside the scheduler (the pause holds it) and is re-armed from the pause document on open. A pause the user pressed, also one a limit joins later, sets `manual` and always waits for them. A limit that still holds pauses again with a new start, so it never plays faster than the grace period. It leaves a `pause.autoplay` divider in @ultimate's transcript (when, and how long after the limit) and the run notes say "played by itself". Play continues each held run where it stopped, through Pi's retry, on the model its agent has by then, so switching an agent's model while paused takes effect on Play. Each Play while the limit still holds spends one of Pi's retries (3 per generation) and pauses again.
- When the limit outlasts those retries, that run fails and the host does not pause again: Pi commits that answer with its generation ended, not sleeping in a retry, so holding would continue nothing and only delay the failure's report. The watchdog treats the failure as not temporary: it reports once to the parent (or @ultimate), with a hint to resume the conversation once the limit resets, and never re-prompts into the limit.

## Timers outside the scheduler

Automation fires are scheduler tasks, so the hold stops them. Timers that start work outside the scheduler `want` `PauseApi` (`api.ts`) and skip while `paused()`:

- the updater's background fetch (`update`);
- cloud backups (`cloud`): **Back up now** refuses with "Ultimate is paused; press Play first".

## UI

- Status line: a quiet `⏸ Pause`; while work still runs `⏳ Pausing… 3 tasks running` (amber), its popover listing each task with its conversation, what it runs and its age; then `⏸ Paused · safe` with `▶ Play` next to it. A rate limit shows `⏸ Rate limited · claude-code · claude-opus-5-5 · #468`, the provider, model and conversation it first hit, so whoever sees it knows who paused everything and why; its popover adds a link to that conversation and the upstream message.
- Under the composer while paused: `Paused — your message runs on Play`.
- ⌘K: **Pause** and **Play**.
- The Play note shows as one amber divider in the transcript.
