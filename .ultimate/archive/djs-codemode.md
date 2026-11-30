# djs as codemode's engine

Archived 2026-11-30 · ref `refs/archive/djs-codemode` (c4ed81ef) · base `3cc07189` on `main`

## Why

Daniel asked, through ultimate-eval's @ultimate: assess djs (github.com/earendil-works/djs, a JavaScript engine in Rust
written "to replace QuickJS in pi's codemode") as codemode's engine, behind an experimental toggle that is off by
default, with a spike and tests to decide whether adopting it is worth it. The hopes were faster script starts,
determinism, and later its continuation dumps to resume a script instead of rerunning it from the journal.

## Where it stopped

Parked: "Park it, wait for Pi". The spike works but was never submitted.

- `extensions/codemode/djs.ts` (236 lines) runs Pi's own prelude unchanged inside djs, speaking Pi's VM protocol, so
  Pi Durable's journal and replay are untouched. It needs no Pi patch, but imports pi-codemode's unexported
  `dist/runtime/prelude-source.js` (listed in `docs/pi-upstream.md`). The setting `codemodeEngine: "quickjs" | "djs"`
  defaults to quickjs. djs's own `console` global had to be turned off (`globals: {}`).
- With djs on, all 49 codemode tests pass, replay and grammar included, and so do 239 subagents and messages tests.
- Measured (medians of 30 runs): djs is 4–5× faster per script (`return 1`: 45 → 9 ms; Pi's prelude is most of djs's
  ~9 ms). But djs runs on the host's main thread: building a 3M-element array stalled the event loop for 135 ms,
  against 1 ms on QuickJS's worker thread.
- Three claims in the brief were wrong: the Pi adapter `js/pi/vm.ts` was never published and was deleted on djs `main`;
  continuation dumps were deleted on `main` in favour of heap snapshots; the module is 768 KB compressed, not 364 KB.

## Decisions

- 1a: park it and wait for Pi to ship djs (rejected: landing the toggle as is; building a worker version first).
- If it lands later: wait for the djs release with snapshots, not 0.2.0, which still has the dumps.
- Next step if resumed: move djs into a worker thread (about +60 lines, estimated), then run the ultimate-eval
  recipe-v2 A/B (ultimate-ab-check skill).
- Resuming from snapshots instead of rerunning would be an addition beside the journal, not a replacement, and needs
  Pi's unreleased driver.

## Touched

`git diff --stat 3cc07189..refs/archive/djs-codemode`: 9 files, +316/−5. `extensions/codemode/djs.ts`, `server.ts`,
`test/djs.test.ts`, two test fixtures, `docs/pi-upstream.md`, `docs/settings.md`. Dependency: `@earendil-works/djs`
0.2.0 exact in `package.json` and `pnpm-lock.yaml`. Pi was on `@earendil-works/pi-codemode` 1.7.0 with quickjs-wasi
3.6.2.

## Conversations

- `quiet-proofs#1257649` Assess djs as codemode's engine, with a spike: the spike, measurements and decisions.
- ultimate-eval `#22889` (project ultimate-eval): the read-only research behind the request.
