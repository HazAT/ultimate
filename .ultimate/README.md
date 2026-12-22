This is Ultimate's own repository, and this setup is the one it is built with: Ultimate plans, delegates, checks its
work, and changes its own code while you talk to it. It self-hosts on the `main` branch from this checkout, so each
landing on `main` reloads or restarts the instance you are talking to.

## What it adds

This setup keeps `update` on, enables `showme`, and adds how the repository is landed:

- `settings.json`: assigns previews to the `fast` family (leaving model choices personal), each worktree isolate installs its dependencies,
  and the lander runs `pnpm check`, then `pnpm test:affected` (the tests the landing reaches, whole suites when a
  shared layer changed), and pushes to `origin`.
- `agents/{ultimate,coordinator,worker,designer,reviewer}.md`: overlays that add this repository's rules and list only the
  skills each role needs in its system prompt. Any skill is still available through `/skill:<name>`.
- `extensions/diff-scan/` + `review-rules.json`: advisory read-only `diff_scan` tool (`ClassifyApi`) that `agents/reviewer.md` runs over a review range to spotlight defensive ceremony, error/side-effect hygiene, speculative complexity, and implementation-restating tests.
- `skills/`: landing smoke checks, old-database checks in a sandbox, A/B runs through ultimate-eval, previews, provider checks and tracing where a file
  came from.

## How to work with it

See [the work model](../README.md#how-work-is-organised-ultimate-and-its-branches) for coordination and
[Surfaces](../README.md#surfaces) for apps beside the conversation. Configuration is on the Settings surface.

## How it runs

See [reload layers](../AGENTS.md#layers-and-how-they-reload), [running the server](../docs/running.md) and
[durability](../docs/durability.md) before changing the running system.

## Read more

`README.md` to start, `AGENTS.md` for the reload layers and the rules, `extensions/README.md` to write extensions.
