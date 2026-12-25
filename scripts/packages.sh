# packages <folder>: installs a folder's packages when missing or older than its lock file; one at a time, so parallel labs
# and calls don't collide. Sourced by `lab`, `roam` and `check.sh`.
packages() {
	(
		cd "$1"
		flock 9
		if [ ! -f node_modules/.package-lock.json ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
			echo "installing packages in $1" >&2
			npm ci --ignore-scripts --no-audit --no-fund --silent >&2
		fi
	) 9<"$1"
}
