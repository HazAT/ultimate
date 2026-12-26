# Ultimate for Pi Roam

These are the plugins of [Ultimate](https://github.com/HazAT/ultimate/tree/roam) and the command that installs them. That page says what Ultimate is and
[has the command](https://github.com/HazAT/ultimate/tree/roam#install). Run it on the machine Pi Roam is installed on, by its own installer or from npm.

It starts Pi Roam if it doesn't run, installs Ultimate's plugins, sees that they run, and prints a link that signs you
in. There, choose a model provider; the rest sets itself up. **It gives this code full access to that Pi, and its agent Ultimate becomes the Pi's Admin.**

- **Update:** run the same command again. Running it twice, or again after it was cut off, doubles nothing.
  Where the new version brings or changes packages, it restarts Pi Roam and says so.
- **If this Pi has Claude Code's plugin or others of these from another address,** the command takes that address off and brings them itself. Their settings and data stay.
  If that address also has plugins that aren't ours, or all of Ultimate, it changes nothing and says what to do.
  Agents that answer through Claude Code can be cut off for a moment.
- **The patches:** if Pi Roam came from pi.dev and is a version we have [patches](https://github.com/HazAT/ultimate/tree/roam/upstream) for, the command makes a patched copy beside it and restarts Pi Roam from that.
  Else it says so, and Ultimate runs without them. `-s -- --without-patches` after `sh` leaves them out.
  - They belong to the installed Pi Roam, not to one Pi: every Pi that `pi-roam` starts runs with them from its next restart on, and without them again from the next restart after an `undo`.
  - The copy is one more folder in pi.dev's own (`pi/install/pi-roam/`), and the link `current` there names it. Nothing in the original is changed.
  - An update by pi.dev's installer replaces the copy without a word. Run the command again to have the patches back.
- **Another Pi than the default one:** put `-s -- --pi <name>` after `sh`.
- **Take it off:** `~/.local/share/ultimate-roam/ultimate/ultimate undo`. It takes Ultimate's rights first, then the plugins, then the patches. `undo --patches`
  takes off only the patches. If you remove the
  plugins on Pi Roam's Plugins page instead, its session keeps those rights and nothing limits it any more.
- **What stays after that:** projects, sessions, models, and what Ultimate remembered. Claude Code's plugin too, if it was on, as sessions may use its models.

What it sets up, and what it leaves alone, is in `plugins/setup/README.md`.

## Which release this is

Each release is numbered `YYYY.M.N`: the year and month in UTC, and N counting from 0 within that month. It stands in the title of its commit, "Ultimate 2026.12.3 as of 1a2b3c4", where
the short id is the commit of Ultimate's source it was made of, and in `release.json` at the top of the release. Releases before 2026.12.3 had neither: their title is "Ultimate as of 1a2b3c4".

```json
{
	"version": "2026.12.3",
	"asOf": "<the whole id of the commit it was made of>",
	"date": "2026-12-26T18:53:00.798Z",
	"releases": [
		{ "version": "2026.12.3", "asOf": "…", "date": "…", "landings": 3, "titles": ["Newest change", "The one before"] }
	]
}
```

`date` is when it was made. `releases` holds the last 20, this one first. `landings` counts what landed since the release before, `titles` names up to 3 of them, the newest first (changes without a public title count but aren't named).
