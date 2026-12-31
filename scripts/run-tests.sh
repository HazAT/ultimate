#!/usr/bin/env bash
# Runs the core tests of the plugins `PLUGINS` names (a glob of their folders; without it all): the one way to them, for `check.sh`
# and for `npm test` in `plugins/`, so that whoever starts them takes the same lock.
set -euo pipefail
cd "$(dirname "$0")/../plugins"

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
# What the tests make in the temporary folder (copies of the plugins, servers' data, browsers' profiles) goes into one folder of
# this run, removed when this script ends, also after a failed test or the time limit below: cases that time out or are cut
# off never reach their own cleanup. A run killed outright leaves its folder; the next one removes it, as while it holds the
# lock no other run uses one.
rm -rf /tmp/ultimate-roam-tests-"$(id -u)".*
TMPDIR=$(mktemp -d /tmp/ultimate-roam-tests-"$(id -u)".XXXXXX)
export TMPDIR
trap 'rm -rf "$TMPDIR"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Each test file starts a server of its own: 8 at once took about 6 GB, 16 over 10. So one per GB that this run may use, less one,
# where that is fewer than Node starts by itself.
AT_ONCE=$(node -p 'Math.max(1, Math.min(os.availableParallelism() - 1, Math.floor(Math.min(process.constrainedMemory() || Infinity, os.totalmem()) / 2 ** 30) - 1))')
echo "Test files at once: $AT_ONCE"

# A run that hangs would hold the lock for good. The whole core takes about 3 minutes, most of it the loader's packages test.
# A test file ends once its cases and hooks did, passed, failed or timed out (`--test-force-exit`): a wait or a process left
# from a case that timed out would keep it alive, and as its results print only when it ends, the run would show nothing.
node ../scripts/time-limit.mjs "${TEST_MINUTES:-12}" node --disable-warning=ExperimentalWarning \
	--import @earendil-works/pi-roam/v1/testing/register --import ./test/facet-cache.ts \
	--test --test-force-exit --test-concurrency="$AT_ONCE" --test-timeout=120000 "${PLUGINS:-*}/test/*.test.ts" 9>&-
