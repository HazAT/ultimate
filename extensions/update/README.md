Keeps the Ultimate clone the host runs from (`host.ultimateRoot`, the `<self>` block's "Ultimate (running host)") current with its `origin`, by fast-forward only, on either the **stable** or **nightly** release channel. On by default, so everyone hears about upstream changes; `extensions.disable: ["update"]` turns it off.

## Channels and versions

- **`stable` (default):** tracks the latest CalVer (`vYYYY.M.PATCH`) release tag merged into `origin/<default branch>` (annotated tags peeled to their commit), fast-forwarding `<default branch>` cleanly without ever detaching `HEAD`. When `origin/<default branch>` has no release tags yet, `update` quietly reports that no stable release exists yet rather than pulling nightly commits.
- **`nightly`:** tracks `origin/<default branch>` directly.
- **Preference:** stored under `update.channel` in `~/.ultimate/settings.json` (shared by all projects using this machine's Ultimate clone) and switched from the update popover header or Settings → Update (`set-channel`).
- **Downgrade guard:** flipping from `nightly` to `stable` while `HEAD` is on `origin/<default>` ahead of the latest release tag never rolls code backwards across newer SQLite/document schemas; it saves `stable` and shows a quiet _"On nightly · will switch to stable at the next release"_ status until a release tag catches up (`isAncestor(HEAD, tag)`).
- **Self-hosted dev checkouts (`projectRoot === ultimateRoot`):** always track `origin/<default branch>` with a quiet `dev` label instead of the channel switch, so setting `stable` for normal apps never pins a separate Ultimate dev repo to release tags.
- **Versions:** CalVer (`YYYY.M.PATCH`, e.g. `2026.12.0`, valid npm semver with no leading zeros), read from `package.json` (`version` on disk, and `git show <target>:package.json` for incoming updates) and displayed in the status-line chip, popover, and Settings → Update.

## Checking

Every running Ultimate compares the clone with its active target (`vYYYY.M.PATCH` tag on `stable`, `origin/<default branch>` on `nightly` or dev checkouts) every 5 minutes, and 30 s after start. That comparison is local and costs nothing. It fetches origin only when the clone's last fetch is older than an hour. The last fetch is read from `.git/FETCH_HEAD`'s mtime, so several Ultimates on one clone (each project's host) fetch at most once an hour between them, and a fetch by hand counts too. The fetch uses `lib/fast-forward.ts`, which retries a GitHub origin over the other transport (SSH ↔ HTTPS), auto-following release tags reachable from fetched branches, and git never prompts. Fetches, summaries and updates hold a clone-wide lock (`.git/ultimate-update.lock`, the core's SQLite-held lock from `lib/lock.ts`, released with its process), and the fetch's age and the summary cache are read again under it. Previews never check, and their `state` and `update` never touch the clone.

When a check finds a new range, the summary model is asked once (`ConversationsApi.askSummaryModel`) for 2–4 plain lines on what it brings. Its input is the range's commit subjects and bodies, never diffs, clipped to 12,000 characters. The answer is cached by `<head>..<origin head>` in `.git/ultimate-update-summary.json`, shared by every Ultimate on the clone; a missing or failing model caches no lines, and the popover shows the commit list instead.

## Status line and Settings

The item is always there (except on previews), and the **Update** section in Settings (⌘K **Update…**) shows the same version, channel switch, status, and actions. While the clone is current it is a quiet, muted `✓ v2026.12.0` (or `✓ up to date` without a version); its popover names the clone, channel, and when it was last checked, and offers **Check now**. Check now (`check`) fetches origin at once, bypassing the hourly gate but under the clone-wide lock, then recounts and summarizes as a background check does; the item spins meanwhile. When it finds commits the popover switches to the behind view, and updating stays a click on **Update now**. Check now also sits in the behind and refused popovers, so a clone can be re-checked after fixing it.

While the clone is behind, the status line shows `↓ v2026.12.1 · update` on `stable` (or `↓ 5 new · update` on `nightly`; `· upgrade` when a migration guide is pending). It is amber with a warning icon when an update would be refused. The popover shows:

- the clone's path;
- how far `main` is behind;
- the summary, when there is one;
- the newest commits (3 under a summary, else 5) and a DiffsHub ↗ link to the range (GitHub origins);
- what the range touches: extensions and web, server, lockfile, bin;
- what each of those needs after an update:
  - extensions and web reload by themselves;
  - server, a changed lockfile or a changed patch need a restart of every Ultimate running from the clone;
  - a changed lockfile or patch also needs `pnpm install`;
  - bin needs a supervisor restart.

**Update now** runs the update. After an update that needs a restart, the item reads `updated · restart`, and the popover offers **Restart now** (the core swap, as `core changed · restart` does). Every Ultimate on the clone shows it once packages were installed after it started, or once `server/` or `shared/` on disk differ from what its core booted with (`host.coreChanged()`, the test that also holds reloads: a landing, another Ultimate's update or an edit), also when another one updated. While `pnpm-lock.yaml` differs from the installed packages, the item reads `install owed` and offers **Retry pnpm install**.

One case restarts by itself: an extension's server facet that fails to load (`host.onLoadError`) while the running core is stale by the same test (core changed or packages installed since boot). It most likely needs the new core, so the host restarts at once through the core swap without draining, busy agents included, and their work resumes in the new process. Facets failing in one reload cause one restart, and none starts within 10 minutes of the last automatic one (`update-auto-restart.json` in the home), so a restart that does not help never loops. A facet that fails while the core is current is a bug and stays a load error.

## Updating

`update` (the popover's Update now; agents may call it too, with optional `{ allowMigration: true }` once a migration is prepared):

1. Fetches origin.
2. Resolves the active channel's target (`vYYYY.M.PATCH` tag on `stable`, `origin/<default>` on `nightly`/dev checkouts) and re-checks `HEAD...<target>` for pending migrations _after_ the fetch and right before merging.
3. Fast-forwards the default branch with `git merge --ff-only`.
4. Runs `pnpm install --frozen-lockfile` when `pnpm-lock.yaml` differs from the installed `node_modules/.pnpm/lock.yaml`. A failed install is retried by the next update.

It refuses, and changes nothing, when:

- the clone has uncommitted changes to tracked files;
- it is on another branch or detached;
- it has diverged from origin;
- the branch it follows shares no commit with it (below);
- `channel === 'stable'` and `origin/<default>` has no release tag yet, or `HEAD` is ahead of the latest release tag (waiting for the next release);
- incoming commits add a `migrations/*.md` guide (excluding `migrations/README.md`), unless `{ allowMigration: true }` is passed;
- the lander is landing into the clone: on a machine where the clone is also the project, landings fast-forward the same branch. It is checked after the fetch, right before the merge; a landing that starts after that sees the moved branch and retries;
- another Ultimate holds the clone's lock.

It never stashes, rebases or resets.

## Following the app to `durable`

The app continues on `origin/durable` once `origin/main` holds another project. After each successful fetch (hourly, **Check now** or **Update now**), under the clone's lock, an installed clone moves along with git refs only (`durable.ts`): it renames local `main` to `durable`, sets its upstream to `origin/durable`, then points `origin/HEAD` there. `HEAD`'s commit, the index, files, commits of its own and other branches stay as they are, so uncommitted changes don't hold it back; they still refuse the update itself. A move cut short is finished after the next fetch.

It moves only when `origin/HEAD` names `main` or `durable`, the checkout is on `main` or `durable` with that branch's upstream at `origin/main` or `origin/durable`, `origin/durable` shares history with it, `origin/main` is gone or shares none, and no other local `durable` is in the way. A git error stops the check instead of counting as an answer; a shallow clone that shares nothing visible asks for `git fetch --unshallow`.

A clone the app is developed in never moves, whichever project's Ultimate checks it, because its lander's branches target `main`. It counts as one when it is this Ultimate's project, or when `~/.ultimate/projects/` holds its default home, which opening the clone as a project once creates. A clone developed in with plain git, or only ever with an `ULTIMATE_HOME` of its own, isn't recognized and moves like an install.

While the followed branch shares no commit with the checkout, the state carries `unrelated` and `refused` says why and what to do: the commands when only they are missing, else what is in the way. The chip stays quiet, nothing counts as incoming, and `update` (with `allowMigration` too), `merge` and `upgrade` refuse.

## Upgrading with @ultimate (`migrations/`)

On both `stable` and `nightly`, whenever `HEAD...<target>` adds a new `migrations/*.md` file (excluding `migrations/README.md`), `update` flags the range before touching disk and replaces **Update now** with **Upgrade with @ultimate** (`upgrade`). Clicking it reads each incoming guide pre-switch via `git show <target>:<path>`, hands the version jump, range, and guide text to running `@ultimate` (deduplicated per `<head>..<target>`), and opens `@ultimate`'s conversation — including in normal user projects where `projectRoot !== ultimateRoot`. Once prepared and confirmed by the user, `@ultimate` applies with `update { allowMigration: true }` and calls `restart` when needed, resuming in the new version with the guide still in context. See `migrations/README.md`.

## Updating with @ultimate

When the clone's only refusal is a diverged branch (commits of its own plus new ones on origin) and the clone is the project this Ultimate serves, the state carries `merge` and the popover offers **Update with @ultimate** instead of the refusal. The item stays brand-coloured, not amber. `merge` checks the state again, sends @ultimate an input naming the branch, the clone and both counts, asking for a coordinator branch that merges `origin/<branch>` with a normal merge (never a rebase, reset or force push), resolves the conflicts it safely can, asks about the rest, runs the checks and lands with `workspace submit`. It then opens @ultimate's conversation. The input is deduplicated per `<head>..<origin head>`, so a second click adds nothing.

Where the clone is not the project (a project run from a separate Ultimate clone), nothing is offered: a branch lives in the project's repository and the lander lands into the project, so it cannot merge into the clone. That clone keeps the plain refusal; merge it by hand.

## Before anything loads

An extension reload, a web build or a restart must never read a checkout that git is still writing, or packages that `pnpm install` is still linking. The extension registers `host.onBeforeLoad` (`loadable` in `server.ts`), which the core awaits before each of the three:

1. It waits until git's `index.lock` is gone (at most 60 s): a fast-forward holds it until every file is written.
2. When `pnpm-lock.yaml` differs from the installed `node_modules/.pnpm/lock.yaml`, it runs the same install under the clone-wide lock, waiting up to 10 minutes for another Ultimate that holds it. A patch-only change counts: its hash sits in the lockfile's `patchedDependencies`.
3. Then the reload, build or restart goes on.

The state is read from disk, never from an event, so every Ultimate on the clone waits the same way, whoever moved it: the lander, **Update now**, another Ultimate or a pull by hand. Calls while one runs join it.

When the install fails, the item reads `install owed`, extensions and the web bundle load as they are with one notice, and a restart is refused with the install's last lines. The failure is remembered: the item keeps offering **Retry pnpm install** even when pnpm wrote its installed lockfile before failing, and the same lockfile is installed again only by that retry. Once a later install succeeds, a facet that still has a load error goes to the automatic restart (see Status line).

## After a landing

The lander installs owed packages (`lib/packages.ts`) and `workspaces`'s `restart-landed` reactor restarts the host
through the core swap when a landing into the running clone changed the core or installed packages (so both work even
with `update` disabled; previews skip them). When `update` is enabled, `onBeforeLoad` still gates reloads, web builds and
restarts behind git's `index.lock` and any remaining owed install.

## Events

Each update records a durable event, emitted in its own commit right after the change, because the clone lives outside storage. A crash in between loses the event, not the update.

- `update.applied`: `{ root, from, to, commits, layers, install }`, for an update that moved the clone.
- `update.refused`: `{ root, reason }`.

## Automatic restarts and other machines

**Auto-restart after updates** in Settings → Update (`set-auto-restart { enabled }`) saves
`update.autoRestartWhenIdle` in `~/.ultimate/settings.json`. It is off by default. When server code or installed
packages change on the shared clone, an opted-in instance starts a 30-second settle window on an update check,
an agent answer, or when background work clears. Ordinary conversation activity does not reset that window. The
swap holds scheduling while active tasks finish their current steps, so busy or queued conversations, landings,
and tests can resume safely in the new core. The drain gives tasks up to 60 seconds; if they are still running, it
releases the hold and retries on a later check or answer without recording a failed attempt or showing a notice.

Auto-restart skips hosts that are paused, updating or installing (including owed or failed installs), or have live
background commands or previews. It does not run on previews themselves or self-hosted dev checkouts. An attempt
is saved in `update-auto-restart.json` before the swap; a failed swap won't retry the same HEAD and installed
lockfile mtime, and recorded attempts are spaced at least 10 minutes apart. Stale extension load errors still
trigger immediate recovery without a drain (see Status line).

**Other machines** reads live update status (`remotes`, no arguments) from one responding project per machine in
user settings' `remotes`, excluding this machine. It reads only while the popover or Settings → Update is open.
**Update** requests a normal fast-forward update on a configured machine (`update-remote { machine }`); it never
approves migrations. **Upgrade on …** opens that machine so its own @ultimate can review the guides and prepare.
