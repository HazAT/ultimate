This is Ultimate's own repository, and this setup is the one it is built with: Ultimate plans, delegates, checks its
work, and changes its own code while you talk to it.

## What it adds

Every built-in is already on; this setup adds how the repository is landed and reviewed:

- `settings.json`: each worktree isolate installs its dependencies, and the lander runs `pnpm check`, then
  `pnpm test:affected` (the tests the landing reaches, whole suites when a shared layer changed), and pushes to `origin`.
- `agents/{worker,designer,coordinator}.md`: project overlays list only the skills these roles need in their system
  prompts. Any skill is still available through `/skill:<name>`.
- `agents/reviewer.md`: one pragmatic reviewer. The overlay runs on the `tiny` family and hands each review to
  Antigravity (`agy acp`, its default model Gemini 4 Neon), which blocks only on real bugs, data loss, security and
  silently wrong results; it relays that verdict and continues the same Antigravity conversation on a re-review.

To adopt parts of this setup in another project, ask its @ultimate for a tour (the `adopt-ultimate-setup` skill);
onboarding offers it too.

## How to work with it

See [the work model](../AGENTS.md#how-work-is-organised-a-forest-of-conversation-trees) for coordination and
[Surfaces](../README.md#surfaces) for apps beside the conversation.

## How it runs

See [reload layers](../AGENTS.md#layers-and-how-they-reload), [running the server](../docs/running.md) and
[durability](../docs/durability.md) before changing the running system.

## Read more

`README.md` to start, `AGENTS.md` for the reload layers and the rules, `extensions/README.md` to write extensions.
