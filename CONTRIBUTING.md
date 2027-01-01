# Contributing

This repository is Ultimate as I use it: my daily driver for working with agents, which I change whenever I need to. I share it as my way of working with
agents, for you to take ideas from, and to use if the way I think about solving problems with agents works for you too. It's in my own interest that it
works well, as I rely on it every day.

It isn't meant to last forever. If I move on, I'll say so here.

## Pull requests and ideas

- **Bugs:** send the fix as a pull request, or describe the bug in [Discussions → Ideas](https://github.com/HazAT/ultimate/discussions/categories/ideas)
  (issues are off).
- **Fixes:** pull requests are welcome.
- **Features:** you may open a pull request, but it gets the label `feature` and is rarely merged. I keep it open as a reference to borrow from.
- **Ideas,** and votes on them, go to [Discussions → Ideas](https://github.com/HazAT/ultimate/discussions/categories/ideas), with no promise that I
  answer there.

To reach me, write to me on X: [@DanielGri](https://x.com/DanielGri).

## Releases

I release when there is a real improvement or something worth sharing: sometimes several times a day, sometimes nothing for two weeks. That's why the
numbers are CalVer, not SemVer: a new one says that something new is there, not whether it breaks anything.

When a change is disruptive, I'll try to ease it in, behind a setting or step by step. But in general: use it, fork it, fix what you need yourself, and
cherry-pick or pull in from mine what you want.

My promise: I keep it up to date for as long as it's my daily driver.

## Plugins of your own

Before you fork, see whether a plugin of your own does it: Ultimate's plugins can be turned off one by one, and yours can add to or replace them without
touching mine, so my updates keep coming. [plugins/agent/docs/own-plugins.md](plugins/agent/docs/own-plugins.md) lists the seams and which of them I
keep stable. Give a public one the GitHub topic `ultimate-plugin`, and the npm keyword of the same name, so that others and their Ultimate find it. I
don't review them.

## Working on your fork

Ultimate is a set of plugins for Pi Roam; the [README](README.md) says what it does.

```sh
git clone --single-branch --branch roam https://github.com/HazAT/ultimate.git ultimate-roam
cd ultimate-roam
```

Ultimate is on the branch `roam`: [`main`](https://github.com/HazAT/ultimate/tree/main) holds another program, the Ultimate app that came before. To pull in or cherry-pick from mine later,
`git remote add upstream https://github.com/HazAT/ultimate.git` once, then `git fetch upstream roam`.

You need Linux, as the scripts use `flock`, and Node 26.15.1 or newer.

```sh
(cd plugins && npm ci --ignore-scripts)
scripts/check.sh          # types, lint, and the core tests of the plugins you changed; --all, or no change yet: every core test
```

`(cd plugins && npm run format)` puts the code in shape.

To try a change on a throwaway Pi with people, a project and a scripted model, on Linux with systemd, you also need Chromium (`ROAM_CHROMIUM`, default `/usr/bin/chromium`) and a built checkout of
[Pi Roam](https://github.com/earendil-works/pi/tree/main/apps/roam) (its `docs/developing.md`, "Setup, once"). The lab takes the daemon from `packages/env/bin/` there: copy in the folder `bin/` of the npm package
`@earendil-works/pi-env` of the same version.

```sh
export ROAM_SOURCE=~/pi   # that checkout
scripts/lab up            # prints the address and the places to open
scripts/lab look chat     # pictures, on desktop and phone, light and dark
scripts/lab down
```

- `scripts/README.md` explains the lab and the other scripts.
- `plugins/<name>/README.md` says what a plugin does, how it is built and what can break.
- `upstream/` holds the changes to Pi Roam that some features need. Every plugin also loads without them.
- `AGENTS.md` holds the rules agents work by here.

Try a change by hand in the lab, and say in the commit message how you did. Tests stay only for landing, stored data, and who can see or do what.
