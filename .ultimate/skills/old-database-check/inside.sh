#!/bin/bash
# The half of run.sh that runs inside its namespace; anywhere else it refuses. Prints ids, kinds and counts;
# of a failed run's log only phases and error names, since its text can hold private contents.
set -euo pipefail
log=/check/supervisor.log
url=http://127.0.0.1:4799
fail() {
  echo "FAILED: $*" >&2
  [ ! -e "$log" ] ||
    grep -oE 'supervisor: [a-z]+$|\b(ERR_[A-Z_]+|E[A-Z]{4,}|TS[0-9]+|[A-Za-z]*Error)\b' "$log" | uniq -c | tail -n 20 >&2
  exit 1
}
[ "$(ls -A / | tr '\n' ' ')" = "bin check dev etc lib lib64 node proc sbin tmp usr " ] || fail "host files are visible"
[ "$(tail -n +3 /proc/net/dev | cut -d: -f1 | tr -d ' ')" = lo ] || fail "a network is reachable"
[ ! -w / ] && [ ! -w /usr ] && [ ! -w /etc ] || fail "more than the scratch folder is writable"
[ "${1:-}" != --isolated ] || exit 0

query() { sqlite3 "file:/check/state/state.sqlite?mode=ro" "$1"; }
post() { curl -s -m 300 -H 'content-type: application/json' -H "origin: $url" -d "$2" "$url$1"; }
paused() {
  [[ $(post /api/extensions/pause/actions/state '{"args":null}') == '{"result":{"paused":true,'* ]] ||
    fail "not paused $1"
  echo "paused $1"
}
# Event handlers run after `ready`, and stopping drops events they have not reached. Only the core knows all handlers, so
# an extension in the sandbox's empty user home asks it how many events they have left.
mkdir -p "$HOME/.ultimate/extensions/old-db-events"
cat >"$HOME/.ultimate/extensions/old-db-events/server.ts" <<'EXTENSION'
export default () => ({ name: 'old-db-events' })
export const actions = {
  left: async (_args, { host }) =>
    (await host.eventLog.reactors()).reduce((left, reactor) => left + (reactor.running ? reactor.lag : 1), 0),
}
EXTENSION
caught_up() {
  local left
  for ((tries = 0; tries < 300; tries++)); do
    left=$(post /api/extensions/old-db-events/actions/left '{"args":null}')
    [[ $left != '{"result":0,'* ]] || return 0
    sleep 0.2
  done
  fail "event handlers did not catch up within 60 s"
}
live() { query "select id, kind, status from tasks where status <> 'terminal' order by id"; }

newest=$(query 'select max(id) from entries')
live >/check/tasks.before
node bin/ultimate.ts --no-open --port 4799 >"$log" 2>&1 &
supervisor=$!
timeout 180 grep -qE -m1 'supervisor: (Ultimate: http|failed)' <(tail -n +1 -F "$log") || fail "no boot in 180 s"
grep -q 'supervisor: Ultimate: http' "$log" || fail "the core did not boot"
paused "after boot"

if [ $# -gt 0 ]; then
  "$@"
  paused "after the command"
  exit 0
fi

caught_up
[[ $(post /api/restart '{"force":true}') == '{"ok":true,'* ]] || fail "the restart was refused"
timeout 180 awk '/supervisor: swapping/ { swapping = 1 } swapping && /supervisor: ready/ { exit }' \
  <(tail -n +1 -F "$log") || fail "no new core in 180 s"
paused "after the restart"
caught_up
# Extensions finish opening before `ready` and a stopping core waits for work in progress: nothing is written after this.
kill "$supervisor"
wait "$supervisor" || fail "the supervisor stopped with an error"
grep -q 'supervisor: stopped' "$log" && ! grep -q 'killing it' "$log" || fail "a core did not stop cleanly"
echo "event handlers caught up, stopped cleanly"
live >/check/tasks.after
diff /check/tasks.before /check/tasks.after || fail "pending tasks changed"
echo "pending tasks unchanged: $(wc -l </check/tasks.after)"
# One start per generation and nothing else: no rollback, and no report, message or answer was written.
entries=$(query "select json_extract(record, '$.kind') || ' ' || coalesce(json_extract(record, '$.data.data.generation'), '')
  from entries where id > $newest order by id" | sort | uniq -c | tr -s ' \n' ' ')
[ "$entries" = ' 1 event.ultimate.started 1 1 event.ultimate.started 2 ' ] ||
  fail "expected one start of generations 1 and 2 only, got:$entries"
echo "new entries: one start each of generations 1 and 2"
[ "$(query 'pragma quick_check')" = ok ] || fail "the database is damaged"
echo "restart proven"
