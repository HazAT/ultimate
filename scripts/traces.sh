# traces <folder>: prints every line there that names a person, a machine, a home folder or a session, and fails if there is one.
# The names to look for are in `private-words` beside this file, where a checkout has it. Who wrote a patch and who holds the licence may
# be named. npm packages are other people's. Sourced by `release`.
traces() {
	local here words own= found
	here=$(dirname "${BASH_SOURCE[0]}")
	# /home/lab is the lab's container, /home/me made up.
	words='/(home|Users)/[a-z]|\.ts\.net\b|\b100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\.[0-9]+\.[0-9]+\b|\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b'
	# A blank line there would be an empty choice, which every line matches.
	[ ! -f "$here/private-words" ] || own=$(sed '/^[[:space:]]*$/d' "$here/private-words" | paste -sd '|')
	[ -z "$own" ] || words="$words|$own"
	found=$(cd "$1" && grep -rnIiE "$words" . --exclude-dir=node_modules --exclude-dir=.git |
		sed -E 's#/home/(lab|me)\b##g' | grep -iE "$words" |
		grep -vE '^\./(([^:]*/)?LICENSE:[0-9]+:Copyright |[^:]*\.patch:[0-9]+:From: )' || true)
	[ -z "$found" ] || { printf '%s\n' "$found"; return 1; }
}
