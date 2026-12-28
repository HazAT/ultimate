---
name: ultimate-release
description: 'Cut a release of Ultimate (a `vYYYY.M.PATCH` tag on main): pick the commit, write the notes, tag with `pnpm release`, then roll it out to the fleet, the website changelog and npm. Use when the user asks to release, tag or ship a version of Ultimate.'
---

# Release Ultimate

A release is a CalVer tag (`vYYYY.M.PATCH`, no leading zeros) on `main`. Stable instances update from tag to tag
(`extensions/update` picks the highest tag), so a tag is what every user gets. The first release, `v2026.12.0`, went
this way on 2026-12-12; this skill is that run with the detours removed.

Releasing needs the user's explicit go in this conversation (AGENTS.md: push permission doesn't cover releases or
publishing). One card gets the go for the whole release; don't ask step by step.

## 1. Prepare: one card

Collect this before asking:

- **Commit:** the tip of `origin/main` (`git fetch && git log --oneline -1 origin/main`), and how many commits since the
  last tag (`git describe --tags --abbrev=0`, `git rev-list --count <tag>..origin/main`).
- **Fleet soak:** ask the fleet operator (`message {to: 'project:omarchy-config', machine: 'rog'}`) whether every
  reachable instance runs that commit, with no extension errors and no new failed runs. When the fleet doesn't run it
  yet, ask the user whether to restart onto it and soak, or tag what already soaked. The user may skip the soak
  ("lets release so I am here"); that's his call.
- **Migration guide:** a breaking change (storage, removed extensions or settings, renamed tools, incompatible
  extension contracts such as a changed `api.ts` or action shape) needs
  `migrations/<version>-<slug>.md` (migrations/README.md); `update` then hands the upgrade to @ultimate. Check
  `git diff --name-only <tag>..origin/main -- server/migrate* migrations/ '*api.ts' '*refs.ts'` and the
  removed-extension list.
- **Dry run:** `pnpm release --dry-run --version <version>` shows the plan, the migrations it found and the
  auto-generated commit list. It writes nothing.
- **Notes draft:** what changes for the user, not a commit list: what's new, what's simpler, what's removed,
  how to upgrade. Measure the claims (`git diff --shortstat <tag>..HEAD`, the extension list before and after).
  Keep the draft at `~/.ultimate/drafts/<tag>-notes.md`, outside the repository. Nothing about private work (memory
  `v2-stays-private`).

The card: the commit and its soak, the version, the notes draft (in an option's preview), and the questions that are
really open (which commit, soak or not). Mark your picks. The go includes restoring the approved notes on the GitHub
release if the workflow publishes others (step 2).

## 2. Tag

```bash
pnpm release --yes --version <version> --notes "$(cat ~/.ultimate/drafts/<tag>-notes.md)"
```

It refuses a dirty tree, a branch other than main, or a main behind origin; runs `pnpm check`; bumps
`package.json` when needed; and pushes the annotated tag atomically with main. Then read it back:

- `git ls-remote origin refs/tags/<tag>`
- `gh run list --repo HazAT/ultimate --workflow release.yml --limit 1 --json headBranch,headSha,conclusion` shows
  `success` for this tag and its commit
- `gh release view <tag> --repo HazAT/ultimate --json isDraft,body` is not a draft, and its body equals the annotated
  tag's notes (`git tag -l --format='%(contents)' <tag>`, ignoring trailing blank lines), guide link included. If the
  workflow published generated PR notes instead (it has), restore only the body
  (`gh release edit <tag> --notes-file <notes>`) and compare again. Never retag, and never overwrite a body someone
  edited by hand.

## 3. Roll out: one message each, right after the tag

- **Fleet** (`project:omarchy-config`): the tag and commit; lift the holds that waited on this release, keeping
  unrelated ones; what may be removed now (old clones), and what stays until a date (backups, about a week). Add a
  to-do with that date to confirm the cleanup.
- **Website changelog** (`project:danielgriesser.com`): the tag, commit and release URL. @changelog writes or
  publishes the entry and deploys, which also picks up README changes such as the setup prompt. Agree on the entry
  before the tag (it can sit as a draft); the message only says "publish".
- **npm CLI**, only when `cli/` changed since the last publish (`git log <last-tag>..<tag> -- cli/`; compare
  `npm view ultimate dist-tags.app` with `cli/package.json`): bump `cli/package.json`'s version in a normal commit first,
  then ask the user to publish with the `shell` tool, `report: 'status'` (npm login is his):
  `cd ~/Projects/ultimate/cli && npm login && npm publish --tag app`. `--tag app` is for this 1.x CLI only:
  `latest` belongs to the 2.x package, Ultimate for Pi Roam. npm takes a few minutes; poll
  `https://registry.npmjs.org/ultimate` until `dist-tags.app` is the new version, and check that `dist-tags.latest`
  is still 2.x. A fresh `npx ultimate@1` on this machine stops at
  "already running", because the live host blocks a second start; test a real first start on another machine
  (the user picked the MacBook Pro).

Each of these answers one-way; report only what came back.

## 4. Report

One final answer: the tag, commit, release URL and workflow result, plus what each rollout message started.
Mark the release to-do done. Afterwards, if this run hit something new, fix this skill.
