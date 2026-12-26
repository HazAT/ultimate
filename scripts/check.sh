#!/usr/bin/env bash
# Who uses whom among the plugins (`plugins/boundaries.mjs`), types and lint of all of `plugins/`, one plugin repository holding
# every plugin (its package.json), then the core tests of the plugins the change touches (`core-tests.mjs`). `scripts/check.sh --all`
# runs the whole core.
# Pi Roam needs Node 26.15.1, which is not this machine's default.
set -euo pipefail
export PATH="$HOME/.local/share/mise/installs/node/26.15.1/bin:$PATH"
cd "$(dirname "$0")/.."
. scripts/packages.sh
packages plugins
node plugins/boundaries.mjs
(cd plugins && npm run --silent check)
node --test --test-timeout=30000 --test-reporter=dot scripts/install/patches.test.mjs scripts/install/update.test.mjs scripts/install/ultimate.test.mjs

if [ "${1:-}" = --all ]; then PLUGINS='*'; else PLUGINS=$(node scripts/core-tests.mjs) || PLUGINS='*'; fi
[ -n "$PLUGINS" ] || exit 0
export PLUGINS
exec scripts/run-tests.sh
