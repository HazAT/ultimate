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
node --test --test-timeout=30000 --test-reporter=dot scripts/install/patches.test.mjs

if [ "${1:-}" = --all ]; then PLUGINS='*'; else PLUGINS=$(node scripts/core-tests.mjs) || PLUGINS='*'; fi
[ -n "$PLUGINS" ] || exit 0
export PLUGINS

# One test run at a time on this machine, a short one too: even one plugin's starts dozens of servers, and several runs at once
# are slow enough to hit the tests' time limits. The kernel frees the lock when this script ends, however it ends, and nothing
# it starts gets the descriptor. Ultimate's lander doesn't count the time between these two lines, so their words stay as they are.
mkdir -p "$HOME/.cache/ultimate-roam"
exec 9>"$HOME/.cache/ultimate-roam/test-run.lock"
if ! flock --nonblock 9; then
	echo "Waiting for the whole test run of another checkout to finish."
	until flock --timeout 30 9; do echo "Waiting for the whole test run of another checkout to finish."; done
	echo "Took the whole test run lock."
fi
# Each test file starts a server of its own: 8 at once took about 6 GB, 16 over 10. So one per GB that this run may use, less one,
# where that is fewer than Node starts by itself. Node takes the number only as a flag, so it goes into package.json's command.
AT_ONCE=$(node -p 'Math.max(1, Math.min(os.availableParallelism() - 1, Math.floor(Math.min(process.constrainedMemory() || Infinity, os.totalmem()) / 2 ** 30) - 1))')
SERVER_TESTS=$(node -p 'require("./plugins/package.json").scripts["test:server"].replace(" --test ", " --test --test-concurrency=" + process.argv[1] + " ")' "$AT_ONCE")
echo "Test files at once: $AT_ONCE"

# A run that hangs would hold the lock for good. The whole core takes 4 minutes, and took up to 9 on a busy machine.
(cd plugins && node ../scripts/time-limit.mjs "${TEST_MINUTES:-12}" bash -c "$SERVER_TESTS && npm run --silent test:page") 9>&-
