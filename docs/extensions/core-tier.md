# Core tier

Part of the [extension guide](../../extensions/README.md).

The core tier is the fixed heart of Ultimate that every other extension may rely on. An extension joins it with one
line in its `api.ts`, `export const tier = 'core'` (`coreTier` in `shared/extension-api.ts`); nothing in `server/`
names them. A user or project folder is core only when it replaces a core built-in of the same name. Discovery reads
the line: a core-tier extension stays enabled whatever `extensions.disable` says (the
ignored entry becomes an extension diagnostic), and `ExtensionInfo.core` marks it, so the first-run choices and
Settings' Extensions section show it as `core` with a locked switch. Being always on, a core-tier service is there for every
extension: consumers `need` it. `want` is for optional extensions' services and for extension points, which another
extension fills. `test/e2e/disable-each.test.ts` boots with each optional extension disabled in turn and expects a
clean catalogue.

An optional extension that runs another optional extension's browser code (its `ui.solid.tsx` or `refs.ts`)
declares it in its `api.ts`, documented like any contract:

- `export const requires = ['dictation', 'read-aloud', 'page-agent']` when it cannot work without them. Discovery then keeps it off
  while one is off, with the diagnostic `side-chat stays off: it requires dictation, which is off`, and the
  Extensions section shows what it requires.
- `export const wants = ['questions']` when it works without it: it hides what needs it while `useEnabled(name)` (from
  `@/sdk/solid`) says it is off.

Lint's `declared-requires` fails on an undeclared one: without it, the other's browser code runs while its server is
off, and the feature half-works with no word why.

Today's core tier: agent, prompt, coding-tools, entries, conversations, models, documents, secrets, theme,
workspaces, subagents, lineage, messages, board, automations, settings (the Settings page), manager (the Extensions
section, the only way to turn an extension back on), onboarding (Get ready, the first run) and sidebar.

Dependencies point one way. A core-tier extension imports (runtime or type), needs and wants only core-tier
extensions; lint's `core-tier-deps` enforces the imports, and the catalogue has no cycles. `pnpm deps`
(`scripts/deps.ts`, part of `pnpm check`) prints the graph between built-in extensions, from every import (runtime,
type, re-export, dynamic) and every `need`/`want` of another extension's token, and fails on a cycle or a core-tier
extension depending on an optional one. The core layers, lowest first, each depending only on layers below it:

1. prompt, coding-tools, documents, secrets, theme, entries: stand alone. entries holds the entry kinds that
   extensions on both sides of a dependency read (`lineage.note`, `board.message`, `board.reply`,
   `automations.fired`), so the reader imports neither writer.
2. models.
3. conversations: titles, summaries, overview, concluding; `ConversationRef`, `FeatureTag`, `AgentMark`.
4. workspaces: worktrees and the lander.
5. subagents: child conversations and standing agents.
6. lineage: branches, notes, project memory.
7. messages: delivery and the `branch` tool. Then board: what waits on the user, its open questions read from messages.
8. automations: schedules, events and context triggers that wake conversations.
9. settings, then manager: the Extensions section and the project decision; then onboarding and agent.
10. sidebar: the sidebar and the @ultimate button, the UI that brings the core together.

Where a lower extension needs something a higher one knows, it declares the contract and the higher one fills it:
server extension points (`conversations.trees` and `conversations.release` from conversations, `workspaces.branches`
from workspaces), web points (`conversations.phase`, `conversations.unsummarized`,
`messages.answers`, `lineage.memory-header`, `workspaces.review`), or durable events (`workspaces.landed`,
`models.login-changed`). Optional extensions plug into the core the same way: phase and questions provide
points and react to events; the core never imports them. A web point is `definePoint` in the owner's `ui.solid.tsx`,
rendered with `<Provided>` and filled by `provides` in another facet (see
[Web points](contracts.md#web-points)).
