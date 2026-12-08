---
name: adopt-ultimate-setup
description: Tour how Ultimate's own repository configures itself (project model families, a coordinator family, one pragmatic reviewer on Antigravity, a lander that runs checks and pushes, worktree setup) and adopt the chosen pieces into the current project's .ultimate/, adapted. Use in step 4 of the onboarding project setup (the tour card), or when someone asks how Ultimate is set up, wants a reviewer "like Ultimate's", or wants to copy its setup.
---

# Adopt Ultimate's own setup

Ultimate's repository is built with Ultimate, and its `.ultimate/` is a working example of a project setup. This skill
shows it to the user and copies the pieces they pick into their project, rewritten for that project. Paths below are
relative to the Ultimate clone (`../..` from this skill); read the live files each time, never from memory, since
they change.

## 1. Tour

Read `.ultimate/settings.json` and every file in `.ultimate/agents/`. In one `ask {text, questions}`,
explain each piece in one or two plain lines: what it is, why Ultimate has it, and what it would be here. End with one
multi-select question listing the pieces below, plus **None, thanks**.

Each piece below names where it lives; take its current values (families, models, checks, overlays) from those
files, not from this skill.

| Piece             | Ultimate's files                                                            | Why it exists                                                                                                                                                  |
| ----------------- | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Model families    | `.ultimate/settings.json` `modelFamilies`                                   | Committed families name each model, so every clone runs its agents on the same models whatever its own families say; agents name a family, not a model.        |
| Reviewer          | `.ultimate/agents/reviewer.md` (an overlay of the shipped `reviewer`)       | One reviewer, no team: it hands each range to Antigravity (`agy acp`) with rules that block only on real bugs, data loss, security and silently wrong results. |
| Coordinator model | `.ultimate/agents/coordinator.md` (an overlay of the shipped `coordinator`) | Branches plan, decide and verify; the strongest model pays off there.                                                                                          |
| Lander            | `.ultimate/settings.json` `lander.checks` and `lander.push`                 | Every landing runs the project's checks on the merged result and pushes; a failure goes back to the submitting branch to fix.                                  |
| Worktree setup    | `.ultimate/settings.json` `isolates.worktree.setup`                         | Each branch works in a fresh worktree without dependencies; setup installs them before the first tool call.                                                    |

Not part of the tour, never copied: `extensions.enable` (personal choices), `modelFamilies.assign.preview` (only for
projects that preview their own extensions), `.ultimate/skills/` and `.ultimate/README.md` (both about Ultimate
itself).

## 2. Adapt

Write only the picked pieces into the project's `.ultimate/`, merging into an existing `settings.json` and keeping
files the project already has. Every piece is rewritten for this project: no text about Ultimate's code, conventions,
commands or people may survive.

- **Logins first.** Before naming any model, list the models the user can run (codemode `ultimate.models()`) and use
  only those. Agents name a family (`family:`, keeping their own `thinking` and `fast` where they differ from it);
  the models go in the project's `modelFamilies`, reusing family names the user already has (codemode
  `ultimate.agents()` and the Agents panel show them). `fast: true` works only on `openai-codex/` and `openai/`
  models (`extensions/subagents/README.md`): keep it where a definition sets it on such a model, drop it otherwise.
- **Reviewer.** Keep the overlay's pragmatic rules, P0–P3 levels and report format, rewriting the blocking list in
  this project's real risks (from its code, tests and docs). Keep the Antigravity hand-off only when the user has
  `agy` logged in and the `acp` and `antigravity` extensions enabled; otherwise drop `addTools` to `[]`, put the rules
  in the overlay's body and leave it on the `review` family, so it reviews itself. Keep `addTools`: without it the
  file replaces the shipped reviewer instead of extending it.
- **Coordinator model.** Recommend the model and thinking of Ultimate's live `lead` family, as the README's
  "Recommended models" does, with its caveat: the Claude Code provider is experimental, depends on Claude
  Code's protocol and account limits, and subscription coverage is not guaranteed. Use it only with a Claude Code
  login (⌘K → **Claude Code setup…** shows it), as its own family like `lead` rather than `default`,
  which would move every conversation of the project; otherwise offer the strongest model they have, or skip the overlay.
- **Lander.** `checks` are the project's own check and test commands, found in its manifests and CI, in order (an
  array runs as a concurrent group), each with a `timeout`. Add `push` only after the owner says yes, naming the
  remote.
- **Worktree setup.** Follow "Worktree setup" in `skills/integrate-ultimate/SKILL.md` (lockfile install, `.env`,
  database, dev port) and prove it in a scratch worktree as it describes.

## 3. Show and commit

Run `git diff` (and `git status` for new files) on `.ultimate/`, show the user the result in your answer, and commit
after they agree. A review of a recent commit range is a cheap first proof; offer it.
