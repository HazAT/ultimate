# infinitary-apps

Archived 2026-11-30 · Ref: none, no isolated branch

## Why

The user asked for a full assessment of infinitary-labs/infinitary-apps: "what are some cool ideas we can borrow? it also
uses pi durable, how? different from ours?"

## Where it stopped

Assessment only, nothing built. The user dismissed the decision card: "let's archive this, it was for nothing".

- The premise was wrong: it does not use Pi Durable. At `6898cf03e` it pins `@earendil-works/pi-ai` and
  `pi-coding-agent` 1.5.0 exactly, patches both (217 lines), and its lockfile and history hold no `pi-durable`.
  Durability is hand-written per concept in SQLite stores (inbox, cards, tasks, schedules); boot rederives state from
  saved facts, with no tool-call replay.
- What it is: an MIT Electron + React desktop app, about 615k lines of source and 482k of tests, public since
  2026-11-20 as an import of private code, nearly all by one author. One "first mate" session with typed tools and no
  bash hands tasks to "crewmates" in worktrees; results come back as cards, never chat.
- Ideas noted, none taken up:
  - Repeated-call nudge: identical completed tool calls wake the orchestrator after 3 failed or 10 succeeded
    (`src/core/storage/taskRepetitionStore.ts:41`). About 100 lines here as an after-tool hint; fits
    harness-nudges-over-model-decisions, but first count on real history how often it would fire and how many were
    legitimate polling or re-runs, and how it overlaps the bash-polling refusal and the coding-tools hints.
  - Event-loop lag reading: their worker-thread freeze recorder (`src/core/freeze/`, 50 ms threshold); a
    `monitorEventLoopDelay` reading in health would be about 50 lines.
  - Wake batching: they hold the first wake 3 s so a burst of reports arrives as one turn
    (`src/core/storage/inboxStore.ts:84`); unverified whether ours already does this.
  - Tabled: taking back a message within 60 s (clashes with an append-only transcript) and an append-only card-evidence
    log (our question entries are already durable).
- Already covered here: decision models (classify with jev), session replay evals (ultimate-eval), runbooks (skills),
  personal panels (extensions).

## Decisions

Proposed, dismissed before an answer (picks 1a 2a 3a 4a, shared by @ultimate): nothing Pi Durable-specific to borrow;
build the repeated-call nudge after counting real repeats; check wake batching before building; archive.

## Touched

Nothing.

## Conversations

#1286432 (assessment), started by #1230068.
