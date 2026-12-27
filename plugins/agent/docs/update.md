# Updating Pi Roam and Ultimate

How Ultimate above all projects updates this Pi, and goes back, once an owner asked for it, in any words or with the message the status bar
gives them. For that session only: an update restarts Pi Roam, which cuts off every agent at work. The command does it all by itself; you start it,
watch it and report.

## 1. Which way this Pi is updated

Find the folder of `ultimate.agent` in `pi__docs__tools__list({})`. The folder above its `plugins/` is where Ultimate runs from.

- **`…/ultimate-roam/ultimate`** (in `~/.local/share`, or `$XDG_DATA_HOME`): installed by Ultimate's command. Its updater is `ultimate`
  in that folder; go on below.
- **A checkout with `MAINTAINER.md` beside `plugins/`:** this Pi is its maintainer's. Do what `MAINTAINER.md` says there, not this guide: it has its own way to
  switch Pi Roam and loads Ultimate as it lands.
- **Anything else:** Ultimate came another way, and only whoever put it there can update it. Say so.

## 2. Before you start

1. Call `overview({ show: "runs" })` and say in the chat, in a sentence or two, what the restart would cut off: agents at work, a landing, a test. An agent's run goes on afterwards; a test or a
   landing check starts over or is lost. If something matters, ask the owner whether to wait. Ask no project to hold back its work for it; if the restart would cut off
   something that can't be done again, tell only that session, once, and say when it is over.
2. `<folder>/ultimate update --status` says how the last update went, and whether one runs.

## 3. Start it

```sh
~/.local/share/ultimate-roam/ultimate/ultimate update                     # both to their newest
~/.local/share/ultimate-roam/ultimate/ultimate update --pi-roam 202612251826 --ultimate 2026.12.4   # what the owner was shown
```

- Pass the versions the status bar showed the owner: if either isn't the newest any more, it refuses and changes nothing. Say what is newest now, and ask again.
- **It returns at once.** The work goes on in a process of its own that the restart doesn't end: a copy of the stored data, Ultimate's newest release,
  Pi Roam's newest build from pi.dev with Ultimate's patches, the plugins loaded, one restart, then a look at what runs.
- **It refuses** before it touches anything: changes in Ultimate's folder, a version that isn't the newest any more, a build of Pi Roam that no release of Ultimate has patches for
  yet (that one waits, and Ultimate alone is updated). It says why; tell the owner.
- **"Nothing to update"**: say so.
- **A usage message** or "has no update yet": this Ultimate is older than the command. Run it once without a command; it brings the newest release, which has `update`. It
  restarts Pi Roam itself and prints a sign-in link, so keep it apart and out of the chat:
  `setsid -f sh -c '"$0" 2>&1 | grep -v _pi-roam >"$1"' ~/.local/share/ultimate-roam/ultimate/ultimate ~/.local/share/ultimate-roam/first-run.log`.
  Afterwards read that log, then start the update.

## 4. While it runs, and after

Look with `ultimate update --status`, a `sleep 20` between looks. The restart cuts off your run; it goes on by itself once Pi Roam is back. Look at the status first then.

- `"outcome": "updated"`: `summary` says from what to what, and how many plugins run. Check `pi__control__plugins__list({})` for failures, then tell the owner in two or three
  sentences what they have now, and anything that failed.
- `"outcome": "failed"`: `summary` says at which step and why; the log (`--status` shows its end, the whole is in the Pi's state folder, `ultimate-update/log`) says more. Tell
  the owner, and offer `back`.
- `"outcome": null` and "cut off": `ultimate update` again carries on from that step, with what was asked then.

## 5. Back

Only once the owner wants it:

- `ultimate back`: Pi Roam's build and Ultimate's release from before the last update, one restart. The data stays, with all that was written since. Pi Roam keeps
  that build until the next update.
- `ultimate back --data`: also the stored data as it was right before the update. **Whatever happened on this Pi since is gone from it**: chats, settings, sign-ins. It lies aside, in
  the folder `aside` of the journal. Only for data that the new version broke; say this to the owner first, in those words.

Both run like the update: they return at once, `--status` follows them, and run again they carry on. Report as above.
