Jump between human prompts in any conversation with a floating counter pill, a Prompt Outline popover, and remappable keyboard shortcuts.

## What it adds

- **Floating `↑ N / M ↓` pill** in `transcript.top`, hidden when a conversation has fewer than two loaded human prompts. Sits in the right gutter on wide screens and aligns cleanly to the bottom-right of the reading column on narrower viewports.
- **Prompt Outline popover** when clicking the `N / M` counter or running **Jump to human prompt…** from the command palette: lists every loaded human prompt with its index, one-line preview, and relative timestamp, highlights the prompt currently in view, supports keyboard navigation and instant filtering, and scrolls smoothly with a brief highlight pulse when jumping.
- **Remappable commands** in the Shortcuts panel and command palette:
  - `prompt-nav.previous` — Previous human prompt (`alt+arrowup`)
  - `prompt-nav.next` — Next human prompt (`alt+arrowdown`)
  - `prompt-nav.outline` — Jump to human prompt…

## Human prompt filtering

Counts only real human messages belonging to the shown conversation (`pi.user` prompts, skill invocations, diff reviews, and direct user answers to question cards via `board.message` with `from === 'user'`), excluding assistant turns, tool calls, system notes, branch wakes, automations, dismissals, and compaction summaries.
