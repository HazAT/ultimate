#!/bin/bash
# Boot the current checkout's HEAD on a paused copy of an old database, in a namespace that sees none of this machine's
# homes, projects, sockets or networks. Everything private lives in one scratch folder, removed however this ends.
# Usage: run.sh <backups/pre-swap-*.sqlite> [command...]   without a command it proves a supervised restart
set -euo pipefail
umask 077
here=$(dirname "$(readlink -f "$0")")
source=$(readlink -e "${1:?Usage: run.sh <backups/pre-swap-*.sqlite> [command...]}")
shift
root=$(git rev-parse --show-toplevel)
[ -z "$(git -C "$root" status --porcelain)" ] || { echo "Commit first: only HEAD is tested" >&2; exit 1; }
cmp -s "$root/pnpm-lock.yaml" "$root/node_modules/.pnpm/lock.yaml" ||
  { echo "node_modules does not match pnpm-lock.yaml: run pnpm install --offline --frozen-lockfile" >&2; exit 1; }

sandbox=
scratch=$(mktemp -d /var/tmp/ultimate-old-db-XXXXXX)
# Every process of this run inherits the lock, so it is free only once none is left.
exec 9>"$scratch/lock"
flock -n 9
echo "scratch: $scratch"
cleanup() {
  # Ending the namespace's first process ends every process in it before bwrap returns.
  if [ -n "$sandbox" ]; then
    pkill -KILL -P "$sandbox" || kill -KILL "$sandbox" 2>/dev/null || true
    wait "$sandbox" 2>/dev/null || true
  fi
  rm -rf "$scratch"
  echo "scratch removed: $scratch"
}
trap cleanup EXIT
trap 'exit 143' TERM
trap 'exit 130' INT
trap 'exit 129' HUP

mkdir "$scratch/home" "$scratch/skill"
cp "$here/inside.sh" "$scratch/skill/"
echo "ultimate:x:$(id -u):$(id -g)::/check/home:/bin/bash" >"$scratch/passwd"
isolated=(
  bwrap --unshare-all --die-with-parent --new-session --hostname old-db --clearenv
  --ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/sbin /sbin --symlink usr/lib /lib --symlink usr/lib64 /lib64
  --ro-bind-try /etc/fonts /etc/fonts --ro-bind-try /etc/alternatives /etc/alternatives
  --ro-bind "$scratch/passwd" /etc/passwd --ro-bind "$(node -p process.execPath)" /node/bin/node
  --proc /proc --dev /dev --tmpfs /tmp --bind "$scratch" /check --remount-ro /
  --setenv PATH /node/bin:/usr/bin --setenv HOME /check/home --setenv ULTIMATE_USER_HOME /check/home
  --setenv ULTIMATE_HOME /check/state --setenv ULTIMATE_NO_OPEN 1
)
"${isolated[@]}" bash /check/skill/inside.sh --isolated

git clone -q --no-local --no-hardlinks "$root" "$scratch/clone"
git -C "$scratch/clone" remote remove origin
cp -a --reflink=auto "$root/node_modules" "$scratch/clone/"
before=$(sha256sum <"$source")
node "$here/copy-paused.ts" "$source" "$scratch/state"

"${isolated[@]}" --chdir /check/clone bash /check/skill/inside.sh "$@" </dev/null &
sandbox=$!
status=0
wait "$sandbox" || status=$?
sandbox=
[ "$(sha256sum <"$source")" = "$before" ] || { echo "FAILED: the source changed" >&2; exit 1; }
echo "source unchanged"
exit "$status"
