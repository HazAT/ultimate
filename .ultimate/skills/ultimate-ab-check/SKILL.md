---
name: ultimate-ab-check
description: 'Run an ultimate-eval A/B of a landed main commit against its parent, and read the results back. Use after landing a change that alters what a scenario exercises (turn flow, delivery and routing, the lander, restart and core swap, prompts and agent definitions) and that no regression test proves, or when asked for an A/B.'
---

# A/B a core change

The ultimate-eval project runs a scripted session (`recipe-v2`) on a commit and scores it. Two runs on the commit
under test and two on its parent rule out crashes and obvious breakage. They are a sample, not proof.

ultimate-eval runs in its own clone, usually on another machine (its entry in the user's `remotes` setting names it),
and gets commits only from `origin`. Branch heads are never pushed; a landing pushes `main`. So the A/B runs on a landed
commit, a regression it finds is fixed by a follow-up branch or a revert, and ultimate-eval must fetch `origin main`
before it checks the commits out: the request says so. When it cannot run a main commit, that is ultimate-eval's to fix;
report its answer, never work around it here.

Each A/B costs about 25 minutes and $5–15. Run one only when both hold:

- The change alters behaviour a scenario exercises: turn flow, delivery and routing, the lander, restart and core
  swap, or prompts and agent definitions, which no test covers.
- No regression test that fails without the change proves it. A rare race the scenario cannot hit rests on its
  regression test; an A/B adds nothing there.

Skip it for a change inside one extension that its tests cover, a rebase without logic changes and UI work. A feature
of several slices gets one A/B on its last landing, not one per slice.

## 1. Pick the two commits

- **Under test:** the landed commit, as a full sha. It must be on `origin/main`
  (`git fetch origin main && git merge-base --is-ancestor <sha> origin/main` in the host clone).
- **Baseline:** its first parent on `main` (`<sha>^1`). Earlier runs of the same baseline count only when they ran on the same
  scenario sha (the run's `scenario@<sha>` in `pnpm eval report`); otherwise run both sides fresh. Name the run ids.
- **Scenario:** one that reaches the changed path. A passing scenario proves only the path it ran: wave 3's
  `recipe-v2` passed 4/4 without reaching an assessment; only `recipe-ambiguous` did (#1219222).
  - `recipe-v2`: turn flow, routing and landing, on small changes only.
  - `recipe-ambiguous`: assessments, @ultimate's picks and question cards.
  - `recipe-reminder`: automations.
  - `recipe-tell`: cross-project `message`s between two instances.
  - Preview rounds, scouts and workers: no scenario reaches them. Prove the change with a focused test or live check
    instead, and say "not exercised" for the A/B.

  Neither commit can run a codemode-only setup: overlays refuse `tools` (#922972).

## 2. Ask ultimate-eval (only @ultimate)

A coordinator says in its report, before `workspace submit`, that its change needs an A/B, which scenario, and what to
watch. When the landing card arrives, @ultimate relays it.
@ultimate, in one codemode call, resolves both shas in the host clone and checks they are on `origin/main` (an
unambiguous abbreviation expands to the full sha; a ref that does not resolve or is not pushed stops the relay before
anything is sent) and sends the message:

```js
const clone = (await ultimate.system()).code.ultimateRoot
await tools.bash({ command: `git -C ${clone} fetch -q origin main` })
const sha = async (ref) => {
  const r = await tools.bash({
    command: `cd ${clone} && s=$(git rev-parse --verify '${ref}^{commit}') && git merge-base --is-ancestor $s origin/main && echo $s`,
  })
  if (r.exitCode !== 0) throw new Error(`${ref} is not a commit on origin/main: ${r.output}`)
  return r.output.trim()
}
const head = await sha('<sha under test>')
const base = await sha(`${head}^1`)
const text = `Request from Ultimate's @ultimate (A/B of a landed core change). Fetch origin main in your Ultimate clone, then A/B:
- Under test: ${head} (<one line on the change>).
- Baseline: ${base} (its parent on main).
- --scenario <the scenario from step 1>, default setup, --repeat 2 each.
When they are done, message the run ids and their results back to Ultimate's @ultimate.`
return {
  head,
  base,
  receipt: await tools.message({ to: 'project:ultimate-eval', machine: '<machine>', text }),
}
```

Only once the script has returned the `Message <n> delivered to ultimate-eval as its message <id>.` receipt, report
the A/B as relayed, citing both full shas and the receipt id. Never say "relayed" before that: a failed or unsent
message then reads as sent.

Then end the turn. The message is one-way: the result arrives later as ultimate-eval's own message (four runs take about 25
minutes). Nothing wakes you when its run dies before messaging back: when the next relevant input finds
no result after about an hour, read the run files (step 3) and `pnpm eval ab --status <label>` there yourself.

## 3. Read the results

Check its message against the run files, in ultimate-eval's checkout on its machine: list the newest runs and read
each `result.json`:

```sh
cd ~/Projects/ultimate-eval/runs && ls -d 2026* | tail -6
for d in <run ids>; do echo "$d $(jq -c '{pass,status,min:.minutes,stuck:.failure.stuck,usd:.scorecard.usage.totalCostUsd,wd:.scorecard.watchdog,real:.scorecard.toolErrorDetail.real,landed:.allLanded,startup:.startupSec}' $d/result.json 2>/dev/null || echo running)"; done
```

A run folder without `result.json` is still running only while its `live.json` names a live `pid`
(`kill -0 $(jq .pid $d/live.json)`). Without one it was abandoned: report it as incomplete, never wait on it.
`pnpm eval report` in `~/Projects/ultimate-eval` prints the passes/N, median minutes and cost matrix per commit. For a
failure, `failure` says where it stood and `transcripts/` holds every conversation.

## 4. Report

Per side: passes/N, minutes, cost, stuck, watchdog failures and retries, real tool errors, all landed, startup
seconds, and the run ids. Then the limits, always:

- At N=2 it rules out crashes and obvious breakage, not small differences.
- Compare time medians only between runs of one eval commit (eval changed how it measures at 877baca); passes,
  routing and cost compare across eval commits.
- Name the paths the change touches that the scenario never reaches (an error branch, compaction, an automation
  fire). Those stay covered only by the regression test for the change.
