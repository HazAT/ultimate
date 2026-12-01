---
name: integrate-ultimate
description: Integrate Ultimate into an existing project. First investigate the project and how its people work on it, then suggest a small set of project-specific extensions, surfaces, agents and settings, and build the chosen ones into <project>/.ultimate/. Use when someone wants to "use Ultimate in this project", "set up Ultimate here", asks what Ultimate could do for a repository, or wants a review team or a lander (checks and push on landing) set up for a project.
---

# Integrate Ultimate into a project

Ultimate is meant to be specialized per project. Built-ins give every project the same agent. A project's `.ultimate/` folder, committed with the repository, adds what only that project needs: settings, agents, skills, and extensions with tools, panels and full-screen surfaces. Everyone who starts `ultimate` in the folder then gets the specialized agent; onboarding asks once whether to use it.

Work in three phases. Do not build anything before the user has chosen.

## 1. Investigate (read-only)

Gather evidence, citing file:line, before forming opinions.

- **Identity:**
  - the remote and whether it is private, since that decides whether to push after building;
  - what the project is;
  - the stack and its real versions (manifests win over docs; READMEs and agent docs are often stale).
- **How it runs:**
  - the dev, build, test and lint commands and the dev server port;
  - deploy;
  - required secrets, by name only (never print or read values; read `.env` keys only by name).
- **The domain model:** what the project's "things" are (posts, services, tickets, datasets), where they live, their states, and how they are created and changed.
- **What Ultimate already has:** the clone's `extensions/` and the open feature pull requests (`gh pr list --repo HazAT/ultimate --label feature`). Adapting one into `.ultimate/` beats building from scratch; change the clone's core only for a clear-cut fix, since edits there conflict with every update.
- **Existing agent assets:** `AGENTS.md`/`CLAUDE.md`, `.pi/skills/` (Ultimate loads these as-is), `.claude/`, prompts, and scripts that agents already drive. These encode the real workflow; reuse them and don't reinvent them.
- **How people actually work:**
  - `git log` subjects;
  - recent agent conversations or threads, if any (in Ultimate: `ultimate.projects()` and conversation search in codemode);
  - TODOs and docs.

  Note what they repeat by hand, what they check in a browser, and which steps cost money or are irreversible.

## 2. Suggest

Map the findings to Ultimate's building blocks:

| Need                                        | Building block                                                                |
| ------------------------------------------- | ----------------------------------------------------------------------------- |
| The agent should know project rules         | `AGENTS.md`/`CLAUDE.md` (already read), or a skill in `.ultimate/skills/`     |
| A recurring multi-step workflow             | a skill (`.pi/skills/` or `.ultimate/skills/`), driven from the conversation  |
| A specialist role                           | an agent definition in `.ultimate/agents/<name>.md`                           |
| Seeing and acting on the domain's things    | an extension with a **surface** (a full-screen app) or a panel                |
| A deterministic operation                   | an extension **action** or **tool** that reuses the project's scripts         |
| A long-running process (dev server, render) | a server facet that manages a child process and cleans up `onClose`           |
| An API key                                  | declare it with `secrets` and read it server-side only                        |
| Recurring work                              | `automations`                                                                 |
| Review by several models, one verdict       | a review team in `agents/` (see "Review team and lander")                     |
| Checks and a push on every landing          | `lander` settings, optionally a `lander` agent (see "Review team and lander") |
| Which built-ins are on                      | `.ultimate/settings.json` `extensions.enable`                                 |

Propose **2–4 ranked suggestions**, not a catalogue. For each, say what the user sees, what it reuses, and what it needs (secrets, processes, costs). Principles:

- **Reuse:** surfaces call the project's own scripts and skills; the agent does the judgment work in the conversation, and the surface shows state and offers one-click entry points.
- **Deliberate costs:** steps that cost money or are irreversible (paid APIs, deploys, publishing) are explicit, human-confirmed clicks.
- **Secrets stay server-side:** never in tool output, the transcript, or the browser.
- **Start small:** one or two surfaces that remove the biggest context switch beat a dashboard of everything.
- **Built-ins:** enable the useful ones. `self` is for developing Ultimate itself; leave it off elsewhere. Keep `instance` on when the project has its own extensions: coordinators preview them with it.

Ask the user to choose, offering defaults. Ask only questions whose answers change what gets built.

## Review team and lander

Both work without setup: the shipped `reviewer` reviews alone on the review model family, or leads any `reviewer-*`
definitions, and `workspace submit` merges and
fast-forwards with no checks and no push. Ultimate's own clone is the working example: the `adopt-ultimate-setup` skill
tours its `.ultimate/` and adapts the chosen pieces (models, checks, review focus) to the project.
Worker reports and submissions state divergence from the task as given (agreements, approach, scope), or "None";
`workspace submit` requires that `divergence` string, and lander reports distinguish any additional changes.

- **Review team:** agent definitions, so it can live in `<project>/.ultimate/agents/` or, for every project, in
  `~/.ultimate/agents/` (a project's file wins by name). Add one `reviewer-<name>.md` per reviewer; the shipped
  `reviewer` then starts them all in parallel and merges their reports, so never override `reviewer` itself. Each runs on a different model the
  user is logged in to (a model family, ⌘K Model families…, or a `model` pin) and named after what it checks (`reviewer-correctness.md`, `reviewer-simplicity.md`,
  `reviewer-architecture.md`). Details: "Review team" in
  `extensions/subagents/README.md`.
- **Project tools or settings for a built-in agent** (@ultimate, the coordinator): never copy its definition. Add
  an overlay, a file of the same name marked by `addTools: [tool]` (`[]` when it only changes settings). It may
  override any setting (`model`, `thinking`, `description`, …) but never `tools`, and its optional body
  is appended to the built-in instructions as project additions; a copy stops following the built-in and the setup
  check warns about it.
- **Lander:** checks and push are per project, in `<project>/.ultimate/settings.json` (read once the project is
  chosen): `"lander": { "checks": [...], "push": "origin" }` lists the project's own check commands in order (an array
  runs as a concurrent group) and the remote to push to; push only with the owner's consent. The lander's checkout
  runs the worktree setup below first. The lander runs no model: a conflict or a failing check goes back to the
  submitting branch, which fixes it and submits again. Details: `extensions/workspaces/README.md`.

## Worktree setup

Coordinators, worktree subagents and the lander each work in a fresh `git worktree`, without the project's ignored
files (dependencies, `.env`, database, generated files). Always check what the project needs there and propose it.

- **Write** `isolates.worktree.setup` in `.ultimate/settings.json`: shell commands run in order in the new worktree,
  with `ULTIMATE_SOURCE` set to the source checkout. Longer lists go into `.ultimate/worktree-setup.sh`, run as
  `["sh -e .ultimate/worktree-setup.sh"]`. Each command must be safe to repeat and finish within 120 seconds.
- **Typical steps:** install from the lockfile (`pnpm install --frozen-lockfile --prefer-offline`, `npm ci`); copy
  `.env` (`[ -f .env ] || cp "$ULTIMATE_SOURCE/.env" .env`); clone a SQLite file, only when the worktree has none yet, with
  `cp --reflink=auto` (`cp -c` on macOS); give the dev server its own port from the worktree's conversation id. The
  lander's checkout needs only what the checks need. Default and configured checkout paths:
  `extensions/workspaces/README.md`.
- **Ask** before Postgres, MySQL or anything needing credentials, and never copy production data without the owner's
  yes.
- **Prove it:** create a scratch worktree the way Ultimate will (the project's `isolates.worktree.add` and `path` when
  set, else `git worktree add --detach <tmp>/1 HEAD`), run the setup there with `ULTIMATE_SOURCE` set and the
  project's checks, remove it (with `isolates.worktree.remove` when set), then commit the settings and any script.

Paths above are relative to the Ultimate clone (`../..` from this skill). Definitions are reread on every start and
settings apply live; nothing needs a restart.

## 3. Build and verify

- **Configuration, written directly:** `.ultimate/settings.json`; `.ultimate/README.md`, a short explainer that onboarding shows; agent definitions; skills with their small helper scripts.
- **Extensions go to a coordinator branch** (as @ultimate, start one per picked extension with the user's words; a coordinator builds it): one folder per extension in `.ultimate/extensions/<name>/` (`server.ts`, `web.solid.tsx`, `README.md`). Follow `extensions/README.md` in the Ultimate clone.
  - Extensions outside the clone import what built-ins import (`@/sdk/solid`, `@/components/…`, clone packages). Type-check them with `node <clone>/scripts/check-extension.ts` from the project; never copy one into the clone to check it.
  - Keep the project's own tooling (type check, lint, format) from scanning `.ultimate/`.
  - A worktree's `.ultimate/` does not reach the running host. Preview it with `instance start`: a clean instance (every agent on `instance.model`) that runs the worktree as its project and loads its `.ultimate/extensions`.
- **Verify against the real project**, not a copy of Ultimate: the preview above, or a temporary `HOME` with the project trusted (`~/.ultimate/trust.json`) and onboarding done, then `node <clone>/bin/ultimate.ts <project> --port <free> --no-open`.
  - Check the extension info for load errors.
  - Call the actions.
  - Open the surfaces in a browser and take screenshots.
  - Never spend money or deploy while verifying.
- **Commit** in the project repository: push if it is private and the owner's policy is to push; ask first if it is public or shared.
- **Hand off:**
  - how to start it (`ultimate` in the folder);
  - what onboarding will ask;
  - what each surface does;
  - which secrets to add in the Secrets panel.
