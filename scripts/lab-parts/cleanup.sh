#!/bin/sh
# cleanup.sh <lab folder>: takes away what a lab made outside its service. systemd runs a copy of it, in the lab's folder,
# however the service ended (stopped, crashed, out of time), so it needs neither the worktree nor node.
main() {
	set -u
	dir="$1"
	case "$dir" in /tmp/ultimate-lab-??????) ;; *) echo "cleanup: not a lab: $dir" >&2; exit 2 ;; esac
	id="${dir##*-}"
	command -v podman >/dev/null && podman rm --force --time 0 --ignore "ultimate-lab-$id" >/dev/null 2>&1
	# The remote machine, if this lab used it: its command line is one argument per line.
	if [ -f "$dir/remote-ssh" ]; then
		set --
		while IFS= read -r argument; do set -- "$@" "$argument"; done <"$dir/remote-ssh"
		timeout 40 ssh "$@" sh -s "$id" <"$dir/remote-cleanup.sh" || echo "cleanup: the remote machine kept folder labs/$id" >&2
	fi
	rm -rf "$dir"
	exit 0
}
main "$@"
