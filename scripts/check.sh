#!/usr/bin/env bash
# Who uses whom among the plugins (`plugins/boundaries.mjs`), stored data an older store can still reach (`plugins/versions.mjs`), no
# prompt words a rule of the harness made needless (`plugins/rules.mjs`),
# types and lint of all of `plugins/`, one plugin repository holding every plugin (its package.json), then the core tests of the
# plugins the change touches (`core-tests.mjs`). `--all` runs the whole core instead. `--fast` stops before the core tests: what a
# landing waits for. `--tests` runs only the whole core: the background check, which has no change to pick by.
# Pi Roam needs Node 26.15.1, which is not this machine's default.
set -euo pipefail
# Where mise has Node 26.15.1, that one goes first.
if command -v mise >/dev/null && node_dir=$(mise where node@26.15.1 2>/dev/null); then export PATH="$node_dir/bin:$PATH"; fi
cd "$(dirname "$0")/.."
. scripts/packages.sh
packages plugins
if [ "${1:-}" = --tests ]; then exec scripts/run-tests.sh; fi
node plugins/boundaries.mjs
node plugins/versions.mjs
node plugins/rules.mjs
(cd plugins && npm run --silent check)
node --test --test-timeout=30000 --test-reporter=dot scripts/install/patches.test.mjs scripts/install/update.test.mjs scripts/install/ultimate.test.mjs
[ "${1:-}" != --fast ] || exit 0

if [ "${1:-}" = --all ]; then PLUGINS='*'; else PLUGINS=$(node scripts/core-tests.mjs) || PLUGINS='*'; fi
[ -n "$PLUGINS" ] || exit 0
export PLUGINS
exec scripts/run-tests.sh
