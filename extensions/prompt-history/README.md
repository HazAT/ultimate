Ctrl+R searches the prompts you sent and puts the one you pick back in the composer, to edit or send again.

- Ctrl+R opens a dialog shaped like the ⌘K palette: your past prompts, newest first, grouped by day, with the
  highlighted one in full beside the list. Type to filter by every word; ↑/↓ move; Enter (or "Use prompt") fills the
  composer you were typing in and focuses it; Esc closes and leaves your draft as it was.
- History lives in this browser's localStorage (`ultimate.ext.prompt-history`): the newest 500 prompts, one per text,
  and at most about 1 MB of JSON (the oldest go first). The dialog reads it again each time it opens, so prompts sent
  in another tab show up. When storage is full or blocked, this tab keeps its history in memory.
- Delete, beside "Use prompt", removes one prompt for good: only a hash of its text is kept (under
  `ultimate.ext.prompt-history.forgotten`), so other tabs and reopened conversations don't bring it back, while sending
  the same text again later does. Prompts longer than 10,000 characters show without highlights.
- Enter fills the box Ctrl+R came from (the side chat's too) as typing would, so ⌘Z brings the draft back.
- It records what a person typed and sent (steer and queue included), read from each conversation's transcript as you
  open it, so older prompts of a conversation appear once you have opened it. Prompts sent by agents, tells and
  automations are left out.

Tests: `pnpm test extensions/prompt-history/` (matching, history and storage; no browser needed).
