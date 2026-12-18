Links in Markdown that open a place in Ultimate: `[Keyboard shortcuts](#open-shortcuts.open)` renders as a quiet inline control named by the command's current title, and a click runs that palette command in this tab, as choosing it in ⌘K would.

Only commands that set `opens: true` (they show a surface, panel, Settings section or dialog and change nothing) become links, and only while their `when` holds in the clicking tab; any other `#open-` link renders as muted text. Rendering never runs anything: the click is the user's permission.

The browser publishes every `opens` command's `{ id, title }` to the root UI state under `ext.open.places` when that list changes, so an agent can read it with `(await ultimate.uiState())['ext.open.places']` before it offers a place. The list is for discovery; the clicking tab decides again.
