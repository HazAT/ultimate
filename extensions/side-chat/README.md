Side chat is a temporary, read-only fork of the shown conversation, for asking or thinking something through without
interrupting it.

**side chat** above the composer forks the shown conversation at its last finished answer (`open {source}`) and
shows the fork in the right panel with its own transcript and composer; the composer's mic dictates there like
anywhere, and replies read aloud as everywhere. The fork runs the `side-chat` agent definition (`agents/side-chat.md`,
family `chat`): read, bash for inspection, memory and web tools, no edits, no worktree. It is left out of the sidebar,
and its id is kept per source in UI state (`ext.side-chat.forks`), so it is back when you return to the source. The
panel's **X** concludes the fork; the source never sees it.
