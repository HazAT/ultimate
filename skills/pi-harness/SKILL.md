---
name: pi-harness
description: Find your way in Pi Durable and Chord, the packages Ultimate's harness is built on, and in how Ultimate maps onto them. Use before working on the harness, persistence, tasks, child conversations, hooks, replay, compaction, reload, or before reading Pi's own code.
---

# Pi Durable, Chord and Ultimate

Read the sources, not summaries. Everything below points into `node_modules/@earendil-works/`.

## Pi Durable

`pi-durable/README.md` is the manual; each concept is one of its sections.

- **Harness:** one open storage and the machinery that runs agents on it; every change is an atomic commit, shown only
  once stored. Ultimate opens it in `server/harness.ts` (SQLite).
- **Conversation, entry, turn, run:** a conversation is a transcript of immutable entries; a turn is one model response
  and its tool calls, a run is the turns from an input to its answer.
- **Task:** a state machine that checkpoints every phase, so a restart continues from the last one. Every task has an
  owner, its conversation or another task. Built-in: `pi.generation` owns the `pi.tool` tasks of its calls. Ultimate's
  own: `defineTask`, and `defineEffect` in `lib/effect.ts`.
- **Child tasks:** a task creates tasks it owns and waits on them (`allSettled`, `failFast`, `any`); abort runs bottom-up.
- **Owned conversations:** a conversation can be owned by a task. Ultimate's branches and subagents are child
  conversations made by `createChild` (`extensions/subagents/children.ts`).
- **Task graph:** `harness.watchTaskGraph()`, every live task with its owner; Ultimate's Tasks panel and
  `ultimate.taskGraph()`.
- **Extensions and hooks:** an extension brings tools, prompt sections, hooks, wraps and tasks. Hooks on
  `GenerationTask` and `ToolTask` (`beforeTool`, `onYield`, `afterRun`, …) adjust the built-in tasks.
- **Replay:** a tool call's intent is committed before it runs; after a crash it reruns only when `replay: "safe"`,
  otherwise the model gets `interrupted`. `api.memo()` keeps a decision across reruns.
- **Compaction:** summarizes older entries into a `pi.compaction` entry; storage keeps everything.
- **Documents:** typed JSON state (`defineDoc`) committed with entries; Ultimate's per-extension state.
- **Reload:** installing an extension under an installed name replaces it; running work keeps the code it started with.

## Chord

`chord/README.md`, then `chord/docs/design.md` (§2 is the concept table) and `chord/docs/plugin-primer/book.md`.

Chord builds apps from objects across hosts: object types, facets (a plugin's declarations for one host), references,
documents, derives (computed values), jobs (owned work that outlives its call) and live plugin reload. Pi Durable runs
on Chord's lower layers. Ultimate imports only `chord/context` (cancellation), `chord/json` and `chord/delta`; it does
not use Chord's objects, facets or plugin reload.

## Ultimate on top

- **Extensions:** `server/extensions.ts` loads each `extensions/<name>/server.ts` and installs it in the Pi Durable
  registry; saving reinstalls it. "Facet" in Ultimate means an extension's server or browser part, not a Chord facet.
- **Effects and owned work:** anything outside the store (a push, a git change, a post) is a durable task created in
  the commit that decides it, with `defineEffect` (`lib/effect.ts`): a post to another Ultimate in
  `extensions/messages/remote.ts`, for example.
- **Reload layers:** the table in `AGENTS.md`.

## Rules that matter

- Replay safety: declare a tool replay-safe only when a rerun does no harm (`lib/replay.ts`).
- Owned work: server code never starts work and drops it (`lib/effect.ts`, `lib/errors.shared.ts`).
- The details of both: [docs/durability.md](../../docs/durability.md).
- Pi upgrades and patches: [docs/pi-upstream.md](../../docs/pi-upstream.md).

## Searching Pi's code

Every package ships its full TypeScript source, comments included: `pi-claude-code` as `src/*.ts`, the others inside
their source maps (`dist/**/*.js.map`, field `sourcesContent`). Read the source there, not the compiled JS; the
`.d.ts` files carry only the public contracts.

`node_modules` is gitignored and its entries are symlinks, so a plain search skips them. Find the files that mention a
term, maps included:

```bash
rg -L --no-ignore -g '!node_modules' -l '<term>' node_modules/@earendil-works
```

Print one file's source from its map (`require()` fails on `.js.map`, so parse it):

```bash
node -e 'const m=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));m.sources.forEach((s,i)=>console.log("// "+s+"\n"+m.sourcesContent[i]))' node_modules/@earendil-works/pi-durable/dist/documents.js.map
```
