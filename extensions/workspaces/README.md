An isolated conversation gets its own Git checkout. Coordinator branches started by @ultimate are isolated by
default; subagents choose it with `isolate: "worktree"`. Uncommitted source changes are not included. The lander,
below, is the only way from a checkout to the project's target branch.

## Isolation

Isolation needs a Git repository with a checked-out branch and a first commit. Until a project has them, `isolation`
returns `{ reason, empty }`, an isolated start fails with that reason, and the project has no lander; once it can be
isolated, `isolation` stands the lander, so a first commit brings it without a restart. `setupGit` (user-only) makes an
empty folder isolatable (`git init` where needed, then an empty first commit) and refuses a folder with files, whose
first commit is a judgement for an agent; onboarding's Git card offers both.

Each conversation has one record in the root `ultimate.workspaces` document. Its checkout is
`<home>/worktrees/<conversationId>` on a branch named with the home hash and conversation id; a conversation started in
a subfolder opens in the same subfolder of its checkout. Repositories whose tooling owns worktrees (monorepo tooling
that must register each tree, a Git setup that refuses worktrees outside one folder) configure where and how they are
made in the project's settings; all three keys are optional:

```json
{
  "isolates": {
    "worktree": {
      "path": "~/trees/{name}",
      "add": "./scripts/tree-add {path}",
      "remove": "./scripts/tree-remove {path}"
    }
  }
}
```

- `path`: where each checkout goes. `{name}` is `ult-<hash>-<conversationId>` (the lander's `ult-lander-<hash>`); the
  template must contain `{name}` and resolve to an absolute path (`~/` is expanded). Checkouts outside
  `<home>/worktrees` are not counted in the disk stats.
- `add`: replaces `git worktree add`. It runs with `sh` in the source checkout, `{name}` and `{path}` filled in as
  single shell words, and must leave a worktree of the source registered at `{path}`; Ultimate then checks out the
  branch. After a failure or crash Ultimate clears the half-made checkout and runs it again, so it must be safe to
  repeat.
- `remove`: replaces `git worktree remove`, run only on a checkout without modified or untracked files; it must leave
  `{path}` unregistered.

`add` and `remove` get five minutes each. Preparation then runs each `isolates.worktree.setup` command (two minutes
each) with `ULTIMATE_SOURCE` set to the source checkout; setup must be safe to repeat. What a project's setup should do (dependencies, `.env`, a copy-on-write
database, a dev port per worktree) is the "Worktree setup" step of the `integrate-ultimate` skill.

The first model request waits for preparation, and every tool call needs a ready, registered checkout; otherwise the
tool except `message` and `ask` is blocked with the reason, so the model can still explain and ask. Failed setup keeps its output tail; the next tool
call retries checkout and setup, so fixing the cause takes effect in the same conversation.

### Recreation and release

A removed checkout is recreated at the same path on the next model request or tool call. A leftover folder there
holding only ignored files (a dev server's `.vite/`) is cleared first; any other is refused. A branch with unlanded
commits is checked out unchanged; a merged or missing one starts at the current target tip. Nested isolates prepare
their source ancestors first.

`release(ids)` removes each checkout that holds nothing only its folder holds: no uncommitted changes and no detached
commits that neither its branch nor the target has. Commits on its branch stay with the branch. It deletes merged
branches and returns the checkouts it kept with their `reason` (work, `busy`, or an error Git hit counting them, so one
damaged checkout never stops the batch). Descendants release before ancestors, and a kept descendant keeps its
ancestors (`descendant: <id>`). Removal is never forced. Release marks the record `removed` in the transaction that
checks run admission, before deleting the folder, and Git writes are serialized per source, so a resumed conversation
never races its own removal; recovery finishes interrupted removals and returns a checkout with newly found work to
`ready`.

On open, a background pass releases concluded conversations' checkouts, then `sweep` removes clean checkouts in
`<home>/worktrees` that no record knows (an earlier chapter made them), naming the others in a notice.

## Tool, actions and service

`workspace status` returns `{ conversationId, workspace }` (the record and tips); `workspace submit` is the lander's,
below.

- `isolation`, `setupGit`: above.
- `info {id}`: the record and current tips. `create {cwd?, title?}` → `{ id }` of a new isolated conversation.
- `github` → `github.com/<owner>/<repo>` of `origin`, or null. `repo` → `{ key, name, url, visibility? }` for
  the sidebar's project header, from one `gh repo view` per process; without `gh` it is the key's `owner/repo`.
- `progress {ids}` (at most 100) → `{ id, uncommitted, unlanded }` for ready checkouts, for the sidebar's in-flight
  rows. `pending {ids}` → the same for checkouts with work at risk, subagents included, for the warning before
  concluding.
- `discard {id}`: removes a clean checkout and keeps its branch until reuse.
- `stats` counts checkouts by state, commits and uncommitted changes; `disk` measures the worktrees directory with
  `du` (on btrfs also the real size with shared blocks counted once), one at a time and cached for a minute.

`WorkspacesApi` (`api.ts`) exposes the records (`get`, `create`, `ready`, `discard`, `release`) and `land(id)`, which
fast-forwards a worker's source to its clean tip for `subagent land`; it refuses moved or diverged targets and never
rebases or pushes. When the project's lander runs checks or pushes, it also refuses the project's own checkout, which
takes code only through `workspace submit`; a coordinator's worktree still takes its children's tips. Workspaces provides `conversations.release` and wants `workspaces.branches` (messages provides it):
`starter` and `working`, for the starter's landing wake.

Browser points (`landing-points.web.ts`): `workspaces.review` (opens a range in Review), `workspaces.landed-note` and
`workspaces.landing-extras` (additions to a landing card).

Info's Workspace section (`Workspaces`, `panel.solid.tsx`) shows the lander queue, the shown conversation's checkout
and statistics, read-only: landing goes through agents.

## Lander

The lander is code; no model runs in it. `workspace submit` requires a non-empty `divergence` (how the result differs
from the request, or "None"), queues the main's clean tip in the root document's `queue` with that divergence, the
submitter's latest visible entry (`at`) as a breadcrumb and its `subject` (title, summary, feature) from
`ConversationsApi.subject`, and returns `{ id, position, lander }` at once; the main keeps working. The subject is the name of what
lands, so a later retitle does not rename it.

One `workspaces.lander` task per source checkout runs in that source's `@lander` conversation: ownerless, labelled
`lander`, its cwd the lander checkout, refusing every input and every `workspace submit`. The project's lander exists
from the moment the extension opens; another source gets one on its first submit. It logs each submission as
`ultimate.lander` entries, which no model sees (`queued`, `started`, each step, each check, the outcome), each committed
with the state change it describes. The same commits record `{ step, at, check? }` in the queue entry's `steps`; when a
submission ends, its steps and outcome move to the root document's `results` (the latest 50).

For each submission it:

1. Resets its detached checkout (`<home>/lander/<hash of source>`) to the target tip. With `lander.push` it fetches
   the remote branch and merges it when ahead.
2. Merges the submitted tip; a conflict reports the conflicting paths. Setup then runs on the merged revision.
3. Runs `lander.checks` in order. An entry is a check or an array of checks run concurrently; a check is a command or
   `{ "command": "pnpm test", "timeout": 180 }`. A watchdog kills the process group after 2 minutes without output or 10
   minutes in total (or the check's own `timeout`, which also caps the silence limit), naming the limit, the failed test
   lines seen so far and the output tail. A failing check reruns once: passing then is flaky, with a note naming what
   failed first. A passed check records its last output line as `summary`; a failed run keeps its output tail in the
   log, so a flaky one can still be diagnosed.
   Then it looks for stale references (below) and keeps those the landing touched as warnings.
4. Fast-forwards the target in the source checkout. If the target moved meanwhile it starts again, at most three
   attempts.
5. With `lander.push`, pushes (never forced); a rejection integrates again once, then is reported.
6. Records the outcome and reports to the submitter: commits, flaky checks, whether it pushed, and "Restarts the host"
   when the landing touches `server/`, `shared/`, `patches/` or `pnpm-lock.yaml` of the running clone
   (`needsRestart`, `lib/layers.ts`); the host restarts itself when the `update` extension is on and this is not a
   preview instance. Every write carries the request id `lander:<submission>`, so a replay writes once.
   - A failure wakes the submitter (`workspaces.lander-report`), which fixes the cause and submits again.
   - A landing ends the branch's work. The report is a note in the submitter. A later commit concludes the branch
     unless work remains: a running background command, or messages' `working` (a run, queued input, a busy subagent,
     an open request from another project, a pending notify); a branch still under way is marked `landedOpen` instead. Next the starter gets the card cut to
     one line plus the divergence: a waking input when that commit concluded the branch, else a note. A `landedOpen`
     branch is concluded when a later run ends with nothing under way, or else its starter wakes once with
     `workspaces.still-open`. A concluded branch's checkout is released. Roots and standing agents stay open; any later
     input resumes a concluded branch.

Each attempt starts from a reset checkout and the integrated commit is memoized after the checks, so a crash resumes
safely. The fast-forward records `landed` on the queue entry in the same commit as the workspace's state; a task that
ends before its report (say, faulted by a reload that changed the document) is resumed by the next one, which skips
merge and checks, pushes `landed.sha` if the target still holds it, and reports the original landing. The extension
restarts a missing or ended lander for every non-empty queue on open, on each reload and when a task of the previous
code faults; a fault of the current code waits for the next submit, so a deterministic fault does not loop.

### Withdraw a submission

Open Ultimate through its Tailscale URL, then choose **Withdraw** on a queued `workspace submit` card before the
lander starts it. As with Conclude, viewers admitted by Tailscale can use the action. Browser withdrawal needs
the signed-in viewer's login from Tailscale Serve. Localhost browsers have no Tailscale login.

Agents call `workspaces.withdraw` in-process as the submitter or `@ultimate` with `{ submission }`.
A repeat for that submission returns its retained withdrawal. Withdrawing leaves the branch open for
resubmission and adds a report to the submitter's transcript without waking it.

### Stale references

Every landing, in every project, warns about paths that no longer exist in the agents, skills and READMEs agents read
(`lib/stale-refs.ts`): `AGENTS.md`, `agents/`, `skills/`, extension READMEs and the same under `.ultimate/`. A
reference is a local Markdown link, or a backticked path whose first segment is a file or folder of the project (so
`provider/model` stays quiet); fenced code is skipped. The lander keeps the warnings in files the landing changed or
pointing at paths it changed, and shows them on the landing card and in the report, as `file:line`, the missing path
and the fix. They never block a landing. `node scripts/refs.ts [project]` lists all of them; this repository's
`pnpm check` runs it. A path meant not to exist (an example, something created later, outside the repository) goes on a
line of `.ultimate/refs-ignore`, as written; a line naming a file accepts all its references. One file, no inline
markers, so the exceptions of a project are reviewed in one place and the scanned Markdown stays clean.

Settings (`.ultimate/settings.json`), both optional:
`"lander": { "checks": ["pnpm check", [{ "command": "pnpm test", "timeout": 180 }, "pnpm test:e2e"]], "push": "origin" }`.
Anything that must follow every landing (a deploy, a notification) is an automation on `workspaces.landed`.

### Events

- `workspaces.landed` (`SubmissionLanded`): emitted in the commit that records a landing, also when only its push
  failed: submission, submitter and `at`, `sha`, `base`, `target`, lander, divergence, the submit-time subject, the
  first ten commits with `commitCount`, the first eight paths and `pushed`. Lineage reacts with one landing note in the
  submitter's tree root (unless the submitter is that root or has none); the lander calls no lineage service. The
  note's model text cites `#<from>/<at>` and always says `Diverged: …`, but leaves out the submit-time summary, which
  is often stale; it freezes the submitter's abstract instead (see the lineage README).
- `workspaces.landing-failed` (`SubmissionFailed`): submission, submitter, target and `reason`. It `fails`
  `workspaces.landed`, so a wait on a landing ends with it. Failed submissions leave no root note.
- `workspaces.withdrawn` (`SubmissionWithdrawn`): submission, submitter, target and `by` for an agent caller.
  It commits with the withdrawal and ends a wait on `workspaces.landed`.
- `workspaces.check` (`CheckRan`): submission, command, `passed`, `failed`, `flaky` or `timeout`, and `ms`, once per
  run, reruns included.

### Cards

Nobody has to open the lander conversation: the submitter follows its submission from the root document. The
`workspace submit` card shows `submit · <tip> → <target>` with a status chip (`queued #2`, the current step, `Landed
<sha> · pushed`, `Not landed`, `Withdrawn`) and an "N steps" toggle, open while it runs, ending in "full log in #<lander>". The
outcome renders as `LandingCard` (`landing.solid.tsx`: feature tag, title, summary, outcome), the same in the lander
log, the submitter's report and the root's landing note: landed starts folded to one line, failed stays open.
