An isolated conversation gets its own Git checkout. Coordinator branches started by @ultimate are isolated by
default; subagents choose it with `isolate: "worktree"`. Uncommitted source changes are not included. The lander,
below, is the only way from a checkout to the project's target branch.

## Isolation

Isolation needs a Git repository with a checked-out branch and a first commit. Until a project has them, `isolation`
returns `{ reason }`, an isolated start fails with that reason, and the project has no lander; once it can be
isolated, `isolation` stands the lander, so a first commit brings it without a restart. @ultimate
makes the first commit (its definition says so).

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
  template must contain `{name}` and resolve to an absolute path (`~/` is expanded).
- `add`: replaces `git worktree add`. It runs with `sh` in the source checkout, `{name}` and `{path}` filled in as
  single shell words, and must leave a worktree of the source registered at `{path}`; Ultimate then checks out the
  branch. After a failure or crash Ultimate clears the half-made checkout and runs it again, so it must be safe to
  repeat.
- `remove`: replaces `git worktree remove`, run only on a checkout without modified or untracked files; it must leave
  `{path}` unregistered.

`add` and `remove` get five minutes each. Preparation then runs each `isolates.worktree.setup` entry in order with
`ULTIMATE_SOURCE` set to the source checkout; setup must be safe to repeat. An entry is a command string (two-minute
default timeout) or `{ "command": "…", "timeout": 600 }` with `timeout` in seconds. What a project's setup should do (dependencies, `.env`, a copy-on-write
database, a dev port per worktree) is @ultimate's to write into the project's `.ultimate/settings.json`.

The first model request waits for preparation, and every tool call needs a ready, registered checkout; otherwise the
tool except `message` and `ask` is blocked with the reason, so the model can still explain and ask. Failed setup keeps its output tail; the next tool
call retries checkout and setup, so fixing the cause takes effect in the same conversation.

A crash can stop Git halfway through removing the checkout of a failed setup: Git still lists it, but its `.git` and
tracked files are gone. The resumed preparation rebuilds it only when its branch is where the preparation put it and
the folder holds nothing but ignored files (`node_modules`); otherwise it deletes nothing and its error names the
command that clears the way. A crash while `git worktree add` still writes files is not repaired.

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
`<home>/worktrees` that no record knows, naming the others in a notice. Automatic releases (on open and after a landing)
skip a record whose branch carries another home's hash, descendants included: a copied database never frees the
checkouts of the home it came from. A home that moved therefore leaves its old checkouts to `discard` or an explicit
`release`. This guards cleanup only; it does not isolate a server running on a copied database.

## Tool, actions and service

`workspace status` returns `{ conversationId, workspace }` (the record and tips); `workspace submit` is the lander's,
below.

- `isolation`: above.
- `info {id}`: the record and current tips. `create {cwd?, title?}` → `{ id }` of a new isolated conversation.
- `github` → `github.com/<owner>/<repo>` of `origin`, or null. `repo` → `{ key, name, url, visibility? }` for
  the sidebar's project header, from one `gh repo view` per process; without `gh` it is the key's `owner/repo`.
- `progress {ids}` (at most 100) → `{ id, uncommitted, unlanded }` for ready checkouts, for the sidebar's in-flight
  rows. `pending {ids}` → the same for checkouts with work at risk, subagents included, for the warning before
  concluding.
- `discard {id}`: removes a clean checkout and keeps its branch until reuse.

`WorkspacesApi` (`api.ts`) exposes the records (`get`, `create`, `ready`, `discard`, `release`), `submit(id, divergence)`, which queues a clean, committed top-level worktree for the lander like `workspace submit`, and `land(id)`, which
fast-forwards a worker's source to its clean tip for `subagent land`; it refuses moved or diverged targets and never
rebases or pushes. When the project's lander runs checks or pushes, it also refuses the project's own checkout, which
takes code only through `workspace submit`; a coordinator's worktree still takes its children's tips. Workspaces provides `conversations.release` and wants `workspaces.branches` (messages provides it):
`starter` and `working`, for the starter's landing wake, and `workspaces.check-cache` (tester provides it): `lookup` and `record`, for reusing and populating cached passing checks.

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
   the remote branch and merges it when ahead, unless the submission already contains it.
2. Merges the submitted tip; a conflict reports the conflicting paths. Setup then runs on the merged revision.
3. Runs `lander.checks` in order. An entry is a check or an array of checks run concurrently; a check is a command or
   `{ "command": "pnpm test", "timeout": 180 }`. When `workspaces.check-cache` is provided (by `tester`), each check on a
   clean integration checkout first looks up a cached pass matching the exact tree (`HEAD^{tree}`), command and Node
   version whose snapshot descends from the landing's `base` (rejecting pre-`base` commits that happen to share a tree
   SHA on reverts); a hit skips `checking:` and logs `checked: <command>` with a `cached (<age>)` summary. Otherwise a
   watchdog kills the process group after 2 minutes without output or 10 minutes in total (or the check's own `timeout`,
   which also caps the silence limit), naming the limit, the failed test lines seen so far and the output tail. Time
   spent queued behind another whole test run does not count toward the total: from a line starting with `Waiting for
   the whole test run` (`test/whole-suite-lock.ts` prints one at once and every 30 s while it waits) until the next
   other line, `Took the whole test run lock.` once it has it. A passed check records its last output line as `summary`
   and writes the pass back to `workspaces.check-cache` once the checkout is verified clean and unchanged; a failed run
   keeps its output tail in the log.
   Then it looks for stale references (below) and keeps those the landing touched as warnings.
4. Fast-forwards the target in the source checkout under the landing lock (below). If the target moved meanwhile, also
   when Git refused because of it, it starts again, at most three attempts; any other refusal fails the landing.
5. With `lander.push`, pushes (never forced); a rejection integrates again once, then is reported. Landing into the
   running clone with a lockfile that differs from the installed one, it runs `pnpm install --frozen-lockfile` there
   (`lib/packages.ts`, under the clone-wide update lock), so a restart boots the landed packages whether or not the
   `update` extension is on; a failed install lands anyway and its card names the fix.
6. Records the outcome and reports to the submitter: commits, whether it pushed, and "Restarts the host"
   when the landing touches `server/`, `shared/`, `patches/` or `pnpm-lock.yaml` of the running clone
   (`needsRestart`, `lib/layers.ts`) and neither failed its package install nor runs in a preview instance. A
   `restart-landed` reactor on `workspaces.landed` triggers the core swap automatically whenever the host clone has no
   install owed and its core changed or packages were installed since boot (whether or not `update` is enabled;
   previews skip it). Every write carries the request id `lander:<submission>`, so a replay writes once.
   - A failure wakes the submitter (`workspaces.lander-report`), which fixes the cause and submits again.
   - A landing ends the branch's work. The report is a note in the submitter. A later commit concludes the branch
     unless work remains: a running background command, or messages' `working` (a run, queued input, a busy subagent,
     an open request from another project); a branch still under way is marked `landedOpen` instead. Next the starter gets the card cut to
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

### Landing lock

Git writes a fast-forward's files and index before it moves the branch, so two landers fast-forwarding one checkout at
once can leave the loser's files staged. The lander and `subagent land` therefore compare and move a branch only while
holding a lock any program can take (`landing-lock.ts`); checks, installs and pushes run outside it.

- **Path:** `ultimate-landing.lock.db` in `git rev-parse --path-format=absolute --git-common-dir`, the same file for every
  worktree.
- **Kind:** a SQLite `BEGIN EXCLUSIVE` transaction, ended with `ROLLBACK`; the file stays. `ultimate-landing.lock` beside
  it names the holder's pid while Ultimate holds it.
- **Wait:** two minutes, then the landing fails with an error naming the lock.

Git commands run by hand, and self-update, don't take it and can still collide with a landing. A host killed during a
fast-forward frees the lock while its Git child may still be finishing.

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
  first ten commits with `commitCount`, the first eight paths and `pushed`. `landings { limit? }` returns the newest,
  for the sidebar's Landed section.
- `workspaces.landing-failed` (`SubmissionFailed`): submission, submitter, target and `reason`. It `fails`
  `workspaces.landed`, so a wait on a landing ends with it.
- `workspaces.check` (`CheckRan`): submission, command, `passed`, `failed` or `timeout`, and `ms`, once per run.

### Cards

Nobody has to open the lander conversation: the submitter follows its submission from the root document. The
`workspace submit` card shows `submit · <tip> → <target>` with a status chip (`queued #2`, the current step, `Landed
<sha> · pushed`, `Not landed`) and an "N steps" toggle, open while it runs, ending in "full log in #<lander>". The
outcome renders as `LandingCard` (`landing.solid.tsx`: feature tag, title, summary, outcome), the same in the lander
log, the submitter's report and the root's landing note: landed starts folded to one line, failed stays open.
