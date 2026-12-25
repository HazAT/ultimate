# Runs on the remote machine: ends what works in this lab's folder and removes the folder. The last lab there also removes
# what Pi Roam and ultimate.branches put on the machine, which all labs share: the daemon, its terminals and uploads, clones.
id="$1"
mkdir -p "$HOME/labs"
exec 9>"$HOME/labs/.lock"
flock 9
end() {
	for process in /proc/[0-9]*; do
		case "$(readlink "$process/$1" 2>/dev/null)" in $2) kill -9 "${process#/proc/}" 2>/dev/null ;; esac
	done
}
end cwd "$HOME/labs/${id:?}*"
rm -rf "$HOME/labs/${id:?}"
if [ -z "$(ls "$HOME/labs")" ]; then
	end exe "*/pi/tools/pi-env-*"
	rm -rf "$HOME/labs" "$HOME/.local/share/pi" "$HOME/.local/share/ultimate-branches" "/tmp/pi-env-$(id -u)"
fi
