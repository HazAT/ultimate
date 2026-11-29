# Whiteboard

Archived 2026-11-29 · ref `refs/archive/whiteboard` (e8b26006) · base `bef5c865` on `main`

## Why

The user wanted a virtual whiteboard to open while talking a problem through in the side chat: "a whiteboard extension
where we can chat in de side chat and open this as our vortual whiteboard talking through problems". It started from
https://github.com/SlightlyOffSync/chicken-scratch. The assessment found chicken-scratch is a one-day-old standalone Bun
app with its own pi agent and login (so no Claude), not embeddable, and took only its idea: the model reads the board as
SVG with element ids and draws by writing SVG.

## Where it stopped

Built and running on a preview, under review, not landed. The user archived it while the look-and-feel card was open,
without giving a verdict on the preview.

- A `whiteboard` extension in Solid, no new dependencies, about 1,100 lines: one board per conversation in an extension
  document; pen, rectangle, ellipse, arrow, text, eraser in six theme colours; pan, pinch and ctrl-scroll zoom; Fit, Undo
  (own last item), Clear (with confirmation).
- A Whiteboard surface (Ctrl+6) with the side chat docked beside the board, plus a right-panel tab; on a phone the board
  fills the screen and the side chat opens as a bottom sheet over it.
- A `whiteboard` tool for the side chat: read returns items as SVG with who drew each, plus a raster picture; it adds and
  erases items, and can't redraw the user's items unless it erases them by id first. On the preview the side chat read
  the board and drew Request → Server → Database boxes itself.
- Checked: desktop and 390 px layouts, authorship per item, a failed write leaves the board unchanged. Not checked: real
  touch, pinch and voice on the Android PWA. Review of `bef5c865..e8b26006` was still running.

## Decisions

- 1a: our own Solid SVG board, chicken-scratch's ideas only (rejected: copying its 2.9k lines of drawing code; running it
  standalone).
- 2a: full-screen surface with the side chat beside it, plus a panel tab (rejected: panel tab only).
- 3a: one board per conversation, shared with its side chat (rejected: per-project boards with a list).
- 4a: the agent adds or deletes anywhere; user strokes protected unless named (rejected: chicken-scratch's replace-only
  the circled region).
- 5a: plain clean strokes; chicken-scratch's pressure and ink look (`hand.ts`, `geom.ts`, MIT) left for later.
- Rejected outright: Excalidraw (brings React), tldraw (React, licence key and watermark).

## Touched

`git diff --stat bef5c865..refs/archive/whiteboard`: 20 files, +1547/−18. New `extensions/whiteboard/` (README, api.ts,
board.shared.ts, board.solid.tsx, call.solid.tsx, raster.ts, refs.ts, server.ts, web.solid.tsx, a test), and small
changes in `extensions/side-chat/` (agent definition tools, dock, pane, panel, question, row, server, side, ui, web). No
dependency changes.

## Conversations

- `quiet-proofs#1239628` Build a Shared Conversation Whiteboard: the assessment of chicken-scratch, the decisions, the
  build and the preview.
