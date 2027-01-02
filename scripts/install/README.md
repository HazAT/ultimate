# Ultimate for Pi Roam

These are the plugins of [Ultimate](https://github.com/HazAT/ultimate/tree/roam) and the command that installs them. That page says what Ultimate is and
[has the command](https://github.com/HazAT/ultimate/tree/roam#install), which `npx ultimate` runs too (the old app is `npx ultimate@1`). Run it on the machine Pi Roam is to run on.

**What it needs:** the curl line only curl and git, no Node; `npx ultimate` Node 20 or newer (tried with 20 and 22). Both give the same result, as the command itself runs on the Node
that comes with Pi Roam.

First it says what it will install where. Where Pi Roam is missing it installs it with pi.dev's own installer (`--yes`: no questions, no enrollment with Radius); a Pi Roam that is there, of that installer
or of npm, is only checked, never updated. It starts Pi Roam if it doesn't run, installs Ultimate's plugins, sees that they run, and ends with how both stand and a link that signs you
in. There, choose a model provider; the rest sets itself up. **It gives this code full access to that Pi, and its agent Ultimate becomes the Pi's Admin.**

- **Before it changes anything** it asks, from the terminal (`/dev/tty`, so that `curl … | sh` can ask too), for git's `user.name` and `user.email` where git has none: every agent's commit needs them.
  Without a terminal, or with `--yes`, it says the two `git config --global` lines instead, and that Ultimate sets them in the first chat when you tell it.
- **"Start Ultimate when this computer starts? [Y/n]",** once per Pi; the answer is noted in `~/.local/share/ultimate-roam/at-boot`. Yes, the default, makes a user service that runs `pi-roam start`:
  `~/.config/systemd/user/pi-roam.service` (enabled, with systemd's lingering where the system allows it, else it starts when you log in and the command says how to change that), or on a Mac
  `~/Library/LaunchAgents/dev.ultimate.pi-roam.plist`, which starts it when you log in. It takes over from the next start; the Pi that runs now goes on as it is. Where there is no
  systemd for the user, as in most containers, it says so: then `pi-roam` starts it after a restart. Without a terminal, or with `--yes`, a new install takes the default; one from before this question doesn't get a service
  unasked. `ULTIMATE_AT_BOOT=yes` or `no` answers it beforehand.
- **Without systemd's user manager, as on a Mac,** agents' commands run without a memory limit, and what a finished branch left running isn't ended. Previews end by themselves;
  everything else an agent starts in the background it ends before it submits or concludes, as its prompt tells it there.
- **The command `ultimate`:** a link `~/.local/bin/ultimate`, beside `pi-roam`, to the command in its folder. Where something else has that name, it stays, and the command says so.
- **The port:** where the default Pi's 8799 is taken by another program, it takes a free port and keeps it as `port` in the Pi's `pi.json`, and says which.
- **Models found on the machine,** in the order the first page offers them, the first one recommended: Claude Code (the `claude` command and `claude auth status`), Codex (`codex login status`, or
  that `~/.codex/auth.json` exists; never its content) and Antigravity (the `agy` command or the app), a sign that there may be a Google AI Ultra plan. It signs nothing in or out. See [Terms](#terms).
- **Its last lines:** the link, which signs you in once within 10 minutes and only on this machine; `pi-roam login --link` for a new one; `pi-roam login --radius` to open it on a phone or another computer
  (a Radius account; it shows a QR code); and what starts Pi Roam after a restart. pi.dev's installer's own lines on PATH, starting Pi Roam and Radius are left out, as this command does or says that.
- **`ultimate status`:** how both stand, changing nothing: Pi Roam's version and build, with our patches or not, whether it runs, whether this command installed it; Ultimate's release and how many of its plugins run; what fails.
- **`ultimate repair`:** has the running Pi's setup give Ultimate above all projects its Admin role back now, where it lost it, and says whether it had it. Nothing after `undo`. It asks the setup over the Pi's socket, so it works on any Pi that runs
  `ultimate.setup`, wherever its plugins come from: `node ultimate.mjs repair` with `PI_ROAM` naming the command `pi-roam`.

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
- **Take it off:** `ultimate undo` (or `~/.local/share/ultimate-roam/ultimate/ultimate undo`). It takes Ultimate's rights first, then the service and the command `ultimate`, then the plugins, then the patches. `undo --patches`
  takes off only the patches. `undo --all` also takes off Pi Roam with pi.dev's installer (`--uninstall --yes`), and the folder `~/.local/share/ultimate-roam`, but only where this command installed Pi Roam:
  it notes that in `~/.local/share/ultimate-roam/pi-roam-installed` before it begins. The Pis' data stays, as pi.dev's uninstall keeps it. If you remove the
  plugins on Pi Roam's Plugins page instead, its session keeps those rights and nothing limits it any more.
- **What stays after that:** projects, sessions, models, and what Ultimate remembered, as they are the Pi's data. Everything else is as before the install:
  - **Plugins the install took off** because Ultimate brings them itself, such as Claude Code's from another address, come back from where they were. The install notes them in
    `~/.local/share/ultimate-roam/before.json` (`before-<name>.json` for another Pi) before it takes them off.
  - **Claude Code's plugin stays only where this Pi has a model provider of it** in its own or a project's settings: sessions and the default model may use its models, and would lose them.
    It then runs from `~/.local/share/ultimate-roam`, which stays for it, and `undo` says how to remove both.
  - **The folder `~/.local/share/ultimate-roam`** goes once no other Pi runs Ultimate from it. Where this command installed Pi Roam it stays for `undo --all`, which takes both off.
    What somebody else put there stays, and `undo` names it.
  - **An install that is refused,** as on a Pi that has Ultimate's plugins from elsewhere, takes off what it fetched.
  - **Left as they are:** the copies of the data `ultimate update` made (below), and a `port` the install had to put into the Pi's `pi.json`.

What it sets up, and what it leaves alone, is in `plugins/setup/README.md`.

## Terms

As each maker's pages said on 2026-12-27; they change, so look again before you rely on it.

- **Claude Code:** Ultimate runs the `claude` command as Anthropic publishes it, unchanged, signed in by you on your machine ([Claude Code: Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance)).
  Anthropic says its plans are meant for its own apps, Claude Code among them; for third-party tools, open-source ones included, it prefers an API key, may draw their use from usage credits rather than the plan's limits,
  and prohibits tools that route third-party traffic against those limits ([Log in to your Claude account](https://support.claude.com/en/articles/13189465-log-in-to-your-claude-account), "Authenticating to subscription plans").
  `plugins/claude-code` refuses to run on usage credits unless allowed.
- **ChatGPT and Codex:** Pi signs in with ChatGPT itself; OpenAI lists Pi among the open-source apps that may use a ChatGPT plan ([Sign in with ChatGPT](https://learn.chatgpt.com/docs/sign-in-with-chatgpt),
  [terms](https://openai.com/policies/sign-in-with-chatgpt-terms)). The `codex` command's own login is only looked at, never used.
- **Google AI Ultra:** Pi signs in to the plan itself; Google lists Pi among the coding agents that may use it, in a trial until 9 January 2027
  ([Use your Google AI Ultra plan in eligible coding agents](https://aistudio.google.com/docs/google-ai-plan-in-other-apps)). Antigravity's own sign-in may not be used by other programs
  ([Antigravity terms](https://antigravity.google/terms), point 6), so Ultimate never does: finding Antigravity only says that the plan may be there.

## Update and back

`ultimate update` brings Pi Roam and Ultimate to their newest, with a copy of the stored data first; `ultimate back` goes back to both as they were.
Ultimate above all projects does it when an owner asks ([its guide](../../plugins/agent/docs/update.md)), and anybody can in a terminal.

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
`back` adds `data` (`true` for `back --data`) and `began`; `back --data` adds `aside` once it puts the data aside.

## Which release this is

Each release is numbered `YYYY.M.N`: the year and month in UTC, and N counting from 0 within that month. It stands in the title of its commit, "Ultimate 2026.12.3 as of 1a2b3c4", where
the short id is the commit of Ultimate's source it was made of, and in `release.json` at the top of the release. Releases before 2026.12.3 had neither: their title is "Ultimate as of 1a2b3c4".

```json
{
	"version": "2026.12.3",
	"asOf": "<the whole id of the commit it was made of>",
	"date": "2026-12-26T18:53:00.798Z",
	"releases": [
		{ "version": "2026.12.3", "asOf": "…", "date": "…", "landings": 3, "titles": ["Newest change", "The one before"], "forYourPi": [] }
	],
	"offered": ["checks-before-landing"]
}
```

`date` is when it was made. `releases` holds the last 20, this one first. `landings` counts what landed since the release before, `titles` names up to 3 of them, the newest first (changes without a public title count but aren't named).
`forYourPi` holds what this release offers a Pi that updates to it, each item with `id`, `what`, `check` and `adopt` (`scripts/README.md`, "For your Pi"); `offered` the ids of every item any release offered, so that none comes twice. Older releases have neither.
