# Working on this repository

Ultimate is a set of plugins for Pi Roam; the [README](README.md) says what it does.

```sh
git clone --single-branch --branch roam https://github.com/HazAT/ultimate.git ultimate-roam
cd ultimate-roam
```

Changes go to the branch `roam`, pull requests too: [`main`](https://github.com/HazAT/ultimate/tree/main) holds another program, the Ultimate app that came before.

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
