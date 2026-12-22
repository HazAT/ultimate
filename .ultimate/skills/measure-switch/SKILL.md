---
name: measure-switch
description: Measure and profile how fast Ultimate's UI switches conversations, on a paused copy of the project's real database, in a real Chromium with a CDP CPU profile. Use when asked to make conversation switching, the sidebar or the transcript faster, or to check that a change did not make them slower.
---

# Measure conversation switches on real data

A fresh preview has a handful of conversations; the slow paths only show with a long history (thousands of
conversations, megabytes of list and view). So the measurement runs on a paused copy of a real database, with the
server and the browser both inside the sandbox of the `old-database-check` skill. Read that skill first: copied data
never opens in `instance start` or any other server, and nothing private leaves the sandbox. Numbers and function names
may; screenshots, transcripts and the raw profile may not.

## 1. Measure

Commit, then run from the checkout to measure:

```bash
RUN=.ultimate/skills/old-database-check/run.sh
M=.ultimate/skills/measure-switch
BACKUP=~/.ultimate/projects/<home>/backups/pre-swap-<time>.sqlite
$RUN $BACKUP sqlite3 -readonly /check/state/state.sqlite \
  'select conversation_id, count(*) from entries group by 1 order by 2 desc limit 10'
$RUN $BACKUP node $M/switch.ts http://127.0.0.1:4799 1 <id,id,...> --rounds 2
$RUN $BACKUP bash -c "node $M/switch.ts http://127.0.0.1:4799 1 <id,id,...> --profile /check/a.cpuprofile &&
  node $M/profile-summary.ts /check/a.cpuprofile"
```

- Pass at least two ids (with one, the warm round switches to the conversation already shown). Pick ids with different
  shapes: a long conversation, a lander, @ultimate, one with many subagents.
- Round 0 is cold (never shown in the tab), later rounds warm (`store.show` paints the kept replica first).
- `settledMs` and `longMs` are the user-facing numbers; `eventKb` shows what the server sends. A tab keeps one event
  stream and a switch only resubscribes on it, so `streams` (new streams during the switch) should stay 0.
- **What each server event costs while a turn streams or branches work:** `renders.ts` counts per event the main-thread
  time until the next task and the DOM mutations in the transcript during that window:

  ```bash
  node .ultimate/skills/measure-switch/renders.ts $URL <id> --seconds 45          # watch: the live host, read-only
  node .ultimate/skills/measure-switch/renders.ts $URL 1 --send "<prompt>"         # one real turn on a fresh preview
  ```

  A paused copy streams nothing, so watch the live host (the page only reads) or send a prompt on a fresh preview.
  Many mutations on every `ops` event are a reason to look for a part that rebuilds DOM where a keyed list or a
  narrower read would only update what changed; `--profile` shows which functions the time went to.

## 2. Compare two trees

One run's warm median moves 30–50 ms with machine load, so compare the two sides interleaved, on the same backup.
Check the base out in a throwaway detached worktree ([comparing before and after](../../../docs/worktrees.md#comparing-before-and-after);
never `git stash`), then:

```bash
node .ultimate/skills/measure-switch/paired.ts <base checkout> "$PWD" $BACKUP 1 <id,id,...> --runs 4 --rounds 3
```

It runs `switch.ts` in a fresh sandbox for A, then B, `--runs` times, and prints each run's warm median, the warm
medians per side and B minus A. Main against main came out 494 against 504 ms settled: differences of that size are
noise. Remove the worktree when done; every sandbox removes its own copy.
