Change, turn off and reset the keyboard shortcut of any command, for every project on this machine.

The map lives under `"shortcuts"` in `~/.ultimate/settings.json`: a command id to the keys that replace its own, or
`null` to turn its shortcut off. Keys use the command syntax (`mod+shift+j`; `mod` is ⌘ on macOS, Ctrl elsewhere).

```json
{ "shortcuts": { "ultimate.sidebar": "mod+shift+s", "agent.compact": null } }
```

The web facet reads the map and hands it to core with `setShortcuts` from `@/sdk/solid`; every command list (the
palette, the key listener, the header tooltips) then shows and runs the new keys. A hand edit of the file applies
live: the server facet sets `reloadOnSettings`, and the page reads the map again when it reloads. Turning the extension
off gives every command its own keys back.

## Actions

- `list` → the map; entries that are neither keys nor `null` (a number, a blank string) are left out.
- `set { id, keys }` → the map after giving command `id` these keys, or turning it off with `keys: null`.
- `reset { id }` → the map after command `id` is back to its own keys; `reset {}` resets every command and keeps
  the entries `list` leaves out, so a hand-written mistake stays in the file for you to fix.

Ids that no command has are kept and ignored, so a shortcut for an extension that is off comes back with it.

## UI

It replaces the System surface's read-only **Shortcuts** tab (palette: `Keyboard shortcuts`) with one that lists
every command by extension, with search and a filter (bound, all, changed, problems). Keys the page registers that
are not commands (a toast region's F6, the talk key) follow under **other keys**, read-only, with a line saying only
commands can change theirs. On a phone the tab fills the screen like the rest of System.

- **Record:** press a row's shortcut, then the new keys; Esc or leaving the field cancels. The field takes every key
  it records (`preventDefault`), so ⌘B records instead of toggling the sidebar. Recording needs a hardware keyboard;
  on a touch screen the field says so.
- **Turn off** and **Reset** show on each row they apply to, without hover, with phone-sized tap targets on touch
  screens.
- **Problems:** keys two commands share when one of them was changed (only one of them runs), keys the browser keeps
  (⌘W, ⌘T) and keys it gives up (⌘⇧V, paste as plain text).
- Recording the same keys as the default resets the row. A failed save shows its error in the tab's header.

Not covered: conflicts that depend on where a command applies (its `when`), and changing keys that are not commands.
