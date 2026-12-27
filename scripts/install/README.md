# Ultimate for Pi Roam

These are the plugins of [Ultimate](https://github.com/HazAT/ultimate/tree/roam) and the command that installs them. That page says what Ultimate is and
[has the command](https://github.com/HazAT/ultimate/tree/roam#install), which `npx ultimate` will run too once Ultimate 2 is published on npm (until then npm's `ultimate` is the old app). Run it on the machine Pi Roam is to run on.

First it says what it will install where. Where Pi Roam is missing it installs it with pi.dev's own installer (`--yes`: no questions, no enrollment with Radius); a Pi Roam that is there, of that installer
or of npm, is only checked, never updated. It starts Pi Roam if it doesn't run, installs Ultimate's plugins, sees that they run, and ends with how both stand and a link that signs you
in. There, choose a model provider; the rest sets itself up. **It gives this code full access to that Pi, and its agent Ultimate becomes the Pi's Admin.**

- **`ultimate status`:** how both stand, changing nothing: Pi Roam's version and build, with our patches or not, whether it runs, whether this command installed it; Ultimate's release and how many of its plugins run; what fails.

- **Update:** run the same command again, or `ultimate update` (below). Running it twice, or again after it was cut off, doubles nothing.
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
  takes off only the patches. `undo --all` also takes off Pi Roam with pi.dev's installer (`--uninstall --yes`), and the folder `~/.local/share/ultimate-roam`, but only where this command installed Pi Roam:
  it notes that in `~/.local/share/ultimate-roam/pi-roam-installed` before it begins. The Pis' data stays, as pi.dev's uninstall keeps it. If you remove the
  plugins on Pi Roam's Plugins page instead, its session keeps those rights and nothing limits it any more.
- **What stays after that:** projects, sessions, models, and what Ultimate remembered. Claude Code's plugin too, if it was on, as sessions may use its models.

What it sets up, and what it leaves alone, is in `plugins/setup/README.md`.

## Update and back

`~/.local/share/ultimate-roam/ultimate/ultimate update` brings Pi Roam and Ultimate to their newest, with a copy of the stored data first; `ultimate back` goes back to both as they were.
Ultimate above all projects does it when an owner asks ([its guide](../plugins/agent/docs/update.md)), and anybody can in a terminal.

- **`update [--pi-roam <build>] [--ultimate <version>]`:** the versions you were shown. If either isn't the newest any more it refuses, as it does with changes in its folder, and changes nothing.
  Pi Roam is updated only where pi.dev's installer brought it, and only to a build a release of Ultimate has patches for; until then Ultimate alone is.
- **It returns at once,** and goes on in a process of its own: a restart of Pi Roam ends every process Pi Roam started, an agent's shell too. In this order:
  a copy of the data, Ultimate's newest release, pi.dev's installer, the command `ultimate` of the new release (the plugins, the patched copy, one restart), a look at what runs.
- **`--status`** says how it stands, with the end of the log. Run again after it was cut off, it carries on from the step it was at.
- **`back`** points Pi Roam at the build it ran before and Ultimate at the release before, and restarts. The data stays as it is now. That build of Pi Roam stays on the disk until the next update, which pi.dev's
  installer would otherwise have removed.
- **`back --data`** also puts back the data as it was right before the update, with the Pi stopped. Everything written since, every session's and the server's, goes aside to `<data>.put-aside-<time>` beside it.
- **What it keeps,** in the Pi's state folder (`pi-roam paths`), `ultimate-update/`: `journal.json`, the `log`, and in `copies/` the last two copies of the data, which hold the Pi's sign-ins (0700).

The journal is what the status bar reads, and what a Pi's own way of switching Pi Roam may write too, so that it shows that one as well:

```json
{
	"command": "update",
	"step": "ultimate",
	"pid": 4242,
	"started": "2026-12-26T19:08:53.843Z",
	"from": { "build": "202612251826-ultimate-2b82ea16", "commit": "<the release's commit>", "version": "2026.12.3" },
	"to": { "build": "202612261900", "commit": "<the release's commit>", "version": "2026.12.4" },
	"withoutPatches": false,
	"copy": "<state>/ultimate-update/copies/2026-12-26T19-08-54-054Z-d3f731f",
	"outcome": null,
	"summary": null
}
```

`command` is `update` or `back`. `step` is the one under way: `copy`, `pull`, `pi-roam`, `ultimate`, `check` (`back`: `back`, `ultimate`, `check`), and `done`. `outcome` is `null` while it runs or was cut off (`pid` alive or not), then
`updated`, `back` or `failed`, with `summary` in words and `ended`. `build` is the folder of pi.dev's install Pi Roam runs from, a patched copy by its name; `from.build` is `null` where Pi Roam came another way, `to.build` where it stays.
`back --data` adds `data: true` and `aside`.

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
