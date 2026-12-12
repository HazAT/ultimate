# Ultimate

Ultimate is a local coding agent with a web UI, built on Pi Durable (`@earendil-works/pi-durable`). It runs this
repository while it edits it: you are probably reading this as Ultimate, about to change yourself. Everything below
tells you which change reloads how, so the conversation you are in keeps running.

## How work is organised

@ultimate, branches, coordinators, notes and landings: README.md "How work is organised" explains how the user works with
Ultimate; [extensions/lineage/README.md](extensions/lineage/README.md) has the mechanics.

## Layers and how they reload

| Path                              | What lives there                                                                                                                                                                                      | How a change goes live                                                                                                                                                                                                 |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `extensions/<name>/web.solid.tsx` | UI of an extension: slots, panels, surfaces, tool and entry renderers, commands                                                                                                                       | Rebuilt into the page about 2 s after a save; open pages switch to the new bundle (drafts and view kept). A broken facet shows an error card; the rest keeps running.                                                  |
| `extensions/<name>/server.ts`     | Agent behaviour: system prompt, tools, hooks (Pi Durable extensions)                                                                                                                                  | Reinstalled on save. Running tool calls finish on the old code; the next call uses the new code.                                                                                                                       |
| `extensions/<name>/api.ts`        | Its contract for other extensions; `export const tier = 'core'` puts it in the always-on core tier, which depends only on the core tier, one way ([the core tier docs](docs/extensions/core-tier.md)) | With the facets that import it.                                                                                                                                                                                        |
| `lib/`                            | Pure helpers extensions share (exec, git, JSON and settings files, secret reads); no state, no extension imports                                                                                      | Like the extensions that import it: rebuilt or reinstalled on save.                                                                                                                                                    |
| `web/`                            | The web core: surface host with primitives, SDK (`web/src/sdk`), transcript, composer, palette                                                                                                        | Rebuilt and switched to like a browser facet. Nothing else to do.                                                                                                                                                      |
| `agents/`                         | Subagent definitions (Markdown with frontmatter)                                                                                                                                                      | Read at each use.                                                                                                                                                                                                      |
| `server/`, `shared/`              | Core plumbing: harness, storage, API, Vite hookup                                                                                                                                                     | Its landing restarts the host by itself. A new process boots and type-checks next to the old one; if it fails you get the error and the old process keeps running. If it succeeds, the run resumes in the new process. |
| `bin/`                            | The supervisor                                                                                                                                                                                        | Only a human restart (`pnpm start`) applies it. Keep it tiny and change it rarely.                                                                                                                                     |
| `cli/`                            | Standalone zero-dependency `ultimate` npm bootstrapper package (`cli/ultimate.mjs`), outside `pnpm-workspace.yaml`                                                                                    | Published manually (`cd cli && npm publish`) only when `cli/` changes.                                                                                                                                                 |

Put behaviour in `extensions/` rather than `server/` whenever you can: it reloads without a restart.
A surface is a full-screen app the user switches to (header, ⌘K, `mod+1…9`); the conversation itself is the built-in
`agent` surface, and a project's apps go in `<project>/.ultimate/extensions/` (see [surfaces](docs/extensions/surfaces.md)).
New UI is a new extension folder, not a change to `web/`: follow the `write-extension` skill, which points into
[extensions/README.md](extensions/README.md), and copy the closest existing one (`status-line`, `coding-tools`).

## Developer reference — read when needed

- [Running the server](docs/running.md): before starting, debugging or testing a server or core swap.
- [Worktrees and integration](docs/worktrees.md): before previewing an isolate, landing or recovering a rejected push.
- [Discovery and settings](docs/settings.md): before changing configuration, trust, resources or `summaryModel` (titles, summaries and reply summaries).
- [Durability](docs/durability.md): before changing persistence, replay or durable UI state.
- [Extension topics](extensions/README.md#topics): before wiring facets, contracts, documents, events or runtime inspection.
- [Subagents](docs/subagents.md): before delegating or changing definitions.
- [Borrowed from Pi](docs/pi-upstream.md): on Pi upgrades or changes to upstream couplings; includes upstream references.
- [pi-harness skill](skills/pi-harness/SKILL.md): before working on the harness, tasks, replay or reload, or reading Pi internals.

## Push permission

The top-level agent may commit verified work, land it and normally push the destination branch to `origin`
(`HazAT/ultimate`), public or private, without asking. `workspace submit` runs checks and pushes. Subagents commit
and report, never push. Never force-push, rewrite history or push secrets. This permission does not cover other
repositories, releases, publishing, deployments or GitHub issue/PR changes. A rejected push or remote advancement:
see [integration details](docs/worktrees.md#standing-permission-to-push-this-repository).

## Conventions

- Commits made through Ultimate's `bash` tool carry an `Ultimate-Conversation: <id>` trailer.
- Pi is the role model: minimal, readable, malleable. Prefer platform features and existing dependencies; justify every
  new dependency in its commit message.
- Public docs, prompts, agent definitions, skills and comments use generic names and examples ("the user", `my-app`),
  never real names, machines, private repos or IPs. LICENSE, upstream attributions and real repo URLs are exempt.
- Plain TypeScript, ESM, run directly by Node 26: erasable syntax only (no enums, namespaces or parameter properties),
  relative imports end in `.ts`.
- Core server/web contracts live in `shared/protocol.ts`; extension-local types live with their extension.
- Pin `@earendil-works/*` packages to exact versions; Pi Durable is experimental.
- `pnpm check` runs format, lint, types, `pnpm deps` (import boundaries, no extension cycles, the core tier depends
  on no optional extension) and `pnpm grep` (pattern rules in `lint/ast-grep/`). It and the tests covering your change
  must pass before a commit.
- A pattern rule (no context beyond the file) is an ast-grep rule in `lint/ast-grep/rules/`, with its past mistake in
  `lint/ast-grep/tests/`; a rule that resolves imports or knows our contracts stays in `lint/ultimate.ts`. A rule that
  finishes a migration lists the files still on the old shape in `ignores`; fixing one deletes its line.
- Tests live with what they test: `extensions/<name>/test/` (browser ones in `test/web/`, spawned processes in
  `test/e2e/`); core and cross-extension tests in the top-level `test/`, with shared helpers in `test/helpers.ts`. Run
  them with the `test` tool: `pnpm test extensions/<name>/`, `pnpm test:e2e extensions/<name>/`, or
  `pnpm test:affected` (`scripts/test.ts`), which the lander runs on every landing.
- Keep `pnpm test` fast: in-process, no real-time waits, default timeouts, polling only through `until` from
  `test/helpers.ts`. Fix or delete a flaky test; never skip it or raise its timeout. Tests may break production rules
  when that makes them simpler. Load tests run only in `ultimate-eval`.
- Every user-visible result is designed, not dumped: status and outcomes get a renderer that matches the existing cards
  (`extensions/subagents/messages.solid.tsx`, `extensions/workspaces/log.solid.tsx`), never plain Markdown. Look at the
  running app first, write the expected look into the task, and check a worker's screenshots against it.

## Review quality

Rules about how agents behave live in prompts and agent definitions, not in code. Code protects only against harm and
quiet failure: data loss, security, silently wrong results, impossible states. A rare edge case that can only end in a
loud error is handled by that error, with no code, test or review round of its own; every error names its fix, so the
agent that hits it recovers by itself. Less code is the goal: every line is one more to keep track of. Lint enforces
only what the user explicitly asked for, and every lint message says why we don't want the pattern and what to do
instead.

The code base is the example every agent copies, so it carries no exceptions to copy: fix the code rather than explain
or excuse it. Code that exists only because of something outside it (an upstream bug, a provider quirk, an edge case
found in the wild) gets its reason in its commit message and a regression test that fails without it.

Each rule and what enforces it. A new check proves in its test that it fails on a real past mistake; a rule leaves the
table once its mistake can no longer happen.

| Rule                                                                         | Enforced by                                                           |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Time is never a stand-in for an event; timers only through named helpers     | `no-raw-timer` (ast-grep), `lib/timers.shared.ts`                     |
| Extensions meet only at contracts; the core tier runs without the rest       | `ultimate/api-only-imports`, `ultimate/core-tier-deps`, `pnpm deps`   |
| An optional extension declares the optional ones whose browser code it runs  | `ultimate/declared-requires`, discovery's `requires`                  |
| Contract files hold only documented contracts, named for their owner         | `ultimate/api-file-shape`, `ultimate/api-naming`                      |
| Extension UI reaches the server only through the SDK                         | `ultimate/no-raw-stream`                                              |
| No swallowed errors                                                          | `ultimate/no-silent-catch`                                            |
| An error never becomes an empty value that looks like an answer              | `no-empty-fallback` (ast-grep), `lib/errors.shared.ts`                |
| A rare case that fails loudly needs no code; every error names its fix       | review                                                                |
| Product code explains itself; comments only document contracts               | `ultimate/no-comments`                                                |
| A call is replay-safe only when a rerun cannot do harm                       | `replay-safe-by-name` (ast-grep), `lib/replay.ts`                     |
| Server work is a durable task, or says why a crash loses nothing             | `ultimate/no-unowned-work`, `lib/effect.ts`, `lib/errors.shared.ts`   |
| Fast tests are in-process, deterministic and keep the default timeout        | `ultimate/no-real-wait-in-fast-tests`, `ultimate/no-test-timeout`     |
| One polling helper in tests                                                  | `no-local-test-polling` (ast-grep)                                    |
| Store queries bind Pi's indexed strings as plain text                        | `no-json-encoded-sql` (ast-grep)                                      |
| A switch over a union names every case                                       | `typescript/switch-exhaustiveness-check`                              |
| Pi couplings are listed and marked                                           | `scripts/pi-upstream.ts`                                              |
| Every agent is a definition the Settings page lists; no prompt built in code | `ultimate/instructions-from-definitions`, `extensions/<name>/agents/` |
| No dead code, shims, slop or tests that restate the implementation           | review                                                                |

Reject slop and jargon: keep code and explanations direct, minimal, and grounded in evidence. No backward-compatibility
shims or speculative fallbacks; move forward and update callers. Commit tests for a feature's core path and one
regression test per bug that actually happened; they exercise behaviour and failure cases, never restate the
implementation. Prove edge cases once instead (a throwaway test or script you run and delete, an action call, a
preview check) and show the command and its output in the report; one-off migrations and retired shapes get no test.
