# npm distribution

Archived 2026-11-29 · Ref: none, no isolated branch

## Why

The user wanted Ultimate installable without a clone: "investigate how we could do releases for ultimate in npm so
anyone who doesn't want to maintain a repo can get it. we could make 0.1 release before removing [the last React core
parts] and then 0.2 right after with just Solid".

## Where it stopped

Assessment only, nothing built, published or tagged. The user dismissed the decision card without answering, and the
branch was concluded; the React removal has since landed, so a 0.1 would now be Solid-only.

- Tried: packing the tree and `npm i -g` into a temporary prefix: 2.2 MB packed, 701 packages, 671 MB, 30 s. As shipped
  it crashes with `ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING` (Node won't strip types inside `node_modules`). With a
  10-line loader hook (`module.registerHooks` + `stripTypeScriptTypes`, passed in `NODE_OPTIONS`) the supervisor, core
  and every extension booted, the web bundle built into the home, and nothing was written into the package folder.
- Blocker: pnpm patches (`pi-durable`, `chord`, `pi-claude-code`) and the `vite` override don't apply for npm
  consumers, and our code calls the patched APIs. `pi-claude-code` was a `github:` dependency fetched over SSH.
- Other findings: `restart` type-checks with `tsc`, a devDependency; the `update` extension only knows git; agents
  would need a `<self>` prompt saying the package is read-only and customisation goes in `~/.ultimate` and
  `<project>/.ultimate`; the lander and worktrees are unaffected (they work on the user's repo). The name `ultimate`
  is taken; `@hazat/ultimate`, `ultimate-agent` and `ultimate-code` were free on 2026-11-22.
- Recommended shape: a global CLI run from the package with a small JS entry that registers the strip hook, the
  patched packages bundled in the tarball, a shrinkwrap, and a documented switch to a clone to change the core. About
  400–550 lines. Easier alternative: a `curl | sh` installer that clones and lets `update` fast-forward it.
- What 0.1 needed: the strip-hook entry, a fix for patched dependencies, a `files` whitelist, a shrinkwrap, an
  npm-aware `<self>` prompt, a non-git `update`, `typescript` for `restart`, a README install section, a release
  workflow with provenance triggered by a tag the user pushes.

## Decisions

Proposed, never answered (picks 1a 2a 3a 4a 5a 6a 7b, shared by @ultimate):

- 1 name: `@hazat/ultimate` (or `ultimate-agent`, or ask for `ultimate`).
- 2 TypeScript: ship `.ts` plus the strip hook (rejected: compiling to JS, which breaks Ultimate reading its own source).
- 3 patched packages: bundle the patched copies (or upstream first, or scoped forks); adds work every Pi release.
- 4 updates: notify only in 0.1, in-app later (or `npm i -g` plus supervisor restart now, or Pi-style release folders).
- 5 publishing: GitHub Actions on a `v*` tag with trusted publishing and provenance (or manual `npm publish`).
- 6 clone switch: documented steps only (or an `ultimate eject` command).
- 7 `restart` type check: skip it when the core is read-only (or move `typescript` to dependencies).

## Touched

Nothing; all test files were deleted. A rebuild would touch `bin/`, the `update` extension, the `<self>` prompt
section, `package.json`, a new `scripts/release.ts` and a release workflow.

## Conversations

- `quiet-machine#873595` Assess npm Distribution for Ultimate: the install test, the assessment and the dismissed card.
