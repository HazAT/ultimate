# Effect UI for the side chat

Archived 2026-11-29 · ref `refs/archive/effect-ui` (ac1e0e88) · base `763705d6` on `main`

## Why

The user wanted to know whether Effect UI (public preview since 2026-11-26, not on npm) fits Ultimate's concepts and
guarantees: "Could we build Ultimate based on effect, even Pi Durable is not based on effect, and hook cleanly into it
so everything kind of behaves and exists and is debuggable the same". Agreed up front: not a rewrite, Pi Durable stays
the backend, and the experiment is one assessment plus "a spike of one small part" on a branch that never lands. The
draw was `Story.explore`, which searches every order of messages and commands for races: the bug class behind many
review rounds on dictation and the side chat dock.

## Where it stopped

The spike is finished and was never submitted. The user closed it: "It was an experiment, but we keep solid for now."

- `extensions/side-chat/effect/`: the dock's state and send pipeline as one Effect UI component (`dock.web.ts`) plus a
  host bridge (`host.web.ts`), behind a side chat setting, **Effect UI engine**, that switches between the old and the
  new logic. Only the dock's status line and error strip render through Effect UI; the rest stays Solid.
- `test/effect-dock.test.ts`: `explore` reproduced all 4 picked bugs (`6e76989b`, `93e12a4b`, `fb7f167d`, `d5aef7df`)
  in milliseconds with the shortest failing path, and passes on today's logic. The old behaviour was re-created as
  small overrides in the test, not the original code. A broader search (57,967 states, depth 6) found no new race and
  was not exhaustive.
- Numbers: state and send code 972 lines before, 1,114 + 355 after, plus about 150 lines of glue in the Solid dock;
  loose module-level variables 7 → 0; side chat chunk 15.5 → 101.7 KB gzipped; whole app 3.02 → 3.11 MB gzipped. A
  blind reviewer scored readability 3/5 before, 4/5 after, but found it harder to follow across the framework.
- Fell short: a real bug slipped past `explore` because it doesn't model page reloads (turn ids restarted after a
  reload and turns stopped mid-send, cause not proven; a per-page id fixed it). Effect's message log shows nothing
  without its DevTools Vite plugin, which the production bundle doesn't run. Lint rejects `_tag`, and Effect UI wants
  `exactOptionalPropertyTypes`. DevTools and its MCP server were not tried.
- Its recommendation: only for state logic with many async steps, never for views (two renderers on one page), and not
  before `@effect/ui` is on npm. A cheaper idea it left: our own exhaustive-order test for `machine.web.ts`, without
  the framework; not built.

## Decisions

- 1a: spike the side chat dock's state and send pipeline (rejected: `machine.web.ts` only, which misses the async glue
  where the bugs are; dictation capture).
- 2b: an Effect UI view mounted in a DOM node, the user's pick over the recommended headless component with a Solid
  view; in the end only the status line and error strip render through it.
- 3a: pin snapshot `94271bb`, vendored (rejected: tracking `@main`); `effect` 4.1.7 came from npm instead.
- 4b: loaded eagerly (rejected: lazy in the side chat chunk).
- 5a: success in numbers: bugs reproduced, flags to 0, lines at most 972, gzip delta, blind readability verdict.
- Overall: stay on Solid and ui-sdk; Pi Durable keeps crash-and-resume, Effect's guarantees hold only within one page.

## Touched

`git diff --stat 763705d6..refs/archive/effect-ui`: 9 files, +2003/−9. New `extensions/side-chat/effect/dock.web.ts`
and `host.web.ts`, `extensions/side-chat/test/effect-dock.test.ts`, and `vendor/effect-ui-94271bb.tgz` (1.7 MB);
changes in `extensions/side-chat/dock.solid.tsx`, `panel.solid.tsx`, `turns.solid.tsx`. Dependencies: `@effect/ui`
snapshot `94271bb` (from pkg.pr.new, vendored) and `effect` 4.1.7, in `package.json` and `pnpm-lock.yaml`.

## Conversations

- `building-blocks#1195653` Assess Effect UI for Side Chat: the assessment, the picks, the spike and its report.
- `building-blocks#1099431` @ultimate: relayed the report; the user's "we keep solid for now" at entry 1212885.
