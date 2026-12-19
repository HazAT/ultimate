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

What Enter sends while a run works lives beside it, as `"composer": { "busyEnter": "followUp" }`: `steer` (the
default; ⌥Enter queues a follow-up) or `followUp` (Enter and a click on send queue, ⌥Enter and the send button's hold
menu steer). The web facet hands it to core with `setBusyEnter`, and every composer's hint, placeholder and send
tooltip follow. Turning the extension off sends it back to `steer`.

## Actions

- `list` → the map; entries that are neither keys nor `null` (a number, a blank string) are left out.
- `set { id, keys }` → the map after giving command `id` these keys, or turning it off with `keys: null`.
- `reset { id }` → the map after command `id` is back to its own keys; `reset {}` resets every command and keeps
  the entries `list` leaves out, so a hand-written mistake stays in the file for you to fix.
- `busyEnter` → `steer` or `followUp`; a missing or unknown value reads as `steer`.
- `setBusyEnter { value }` → the value, after saving it as `composer.busyEnter`; a `"composer"` that is not an object
  is refused, writing nothing.

Ids that no command has are kept and ignored, so a shortcut for an extension that is off comes back with it.

## UI

**Settings → Keyboard shortcuts** (palette: `Keyboard shortcuts`) lists every command by extension, with search and a
filter (bound, all, changed, problems); collapsed, it reads `24 shortcuts · 2 changed · 1 problem`. Keys the page registers that
are not commands (a toast region's F6, the talk key) follow under **other keys**, read-only, with a line saying only
commands can change theirs.

- **Mid-run send behaviour** (at the top): `steer` (the default) or `queue follow-up`; "⌥ + Enter and holding send
  perform the alternative."
- **Record:** press a row's shortcut, then the new keys; Esc or leaving the field cancels. The field takes every key
  it records (`preventDefault`), so ⌘B records instead of toggling the sidebar. Recording needs a hardware keyboard;
  on a touch screen the field says so.
- **Turn off** and **Reset** show on each row they apply to, without hover, with phone-sized tap targets on touch
  screens.
- **Problems:** keys two commands share when one of them was changed (only one of them runs), keys the browser keeps
  (⌘W, ⌘T) and keys it gives up (⌘⇧V, paste as plain text).
- Recording the same keys as the default resets the row. A failed save shows its error above the list.

Not covered: conflicts that depend on where a command applies (its `when`), and changing keys that are not commands.
