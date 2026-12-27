// Whether a command's processes still work, read from /proc: what tells a long build or render that prints nothing from a
// command that hangs. Linux only; elsewhere nothing can be read, and nothing counts as dead.
import { readdirSync, readFileSync } from "node:fs";

/**
 * The work of the processes `roots` started, as one value that changes while any of them works: their CPU time and that
 * of the children they waited for, the bytes they read and wrote (files, pipes and the network alike), and which
 * processes there are. `undefined`: none of them runs, /proc can't be read, or one of them is `ssh`, whose work is
 * done on another machine, where nobody here sees it.
 */
export function workOf(roots: readonly number[]): string | undefined {
	const all = processes();
	if (all === undefined) return undefined;
	const tree = new Set(roots.filter((pid) => all.has(pid)));
	// By its session or group too: one whose parent has ended stays in them.
	for (let size = -1; size < tree.size; ) {
		size = tree.size;
		for (const [pid, { parent, group, session }] of all)
			if (tree.has(parent) || tree.has(group) || tree.has(session)) tree.add(pid);
	}
	if (tree.size === 0 || [...tree].some((pid) => all.get(pid)!.name === "ssh")) return undefined;
	let ticks = 0;
	let bytes = 0;
	for (const pid of tree) {
		ticks += all.get(pid)!.ticks;
		bytes += ioOf(pid);
	}
	return `${ticks}:${bytes}:${[...tree].sort().join(",")}`;
}

/** The children of `parent` that lead a process session of their own, as a command a tool runs does. */
export function commandsOf(parent: number): number[] {
	const all = processes();
	if (all === undefined) return [];
	return [...all].flatMap(([pid, { parent: of, session }]) => (of === parent && session === pid ? [pid] : []));
}

/** Of `pids`, those with an argument that `fits`. */
export function withArgument(pids: readonly number[], fits: (arg: string) => boolean): number[] {
	return pids.filter((pid) => {
		// biome-ignore lint/plugin/empty-fallback: a process that ended meanwhile has no argument.
		try {
			return readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").some(fits);
		} catch {
			return false;
		}
	});
}

type Seen = {
	readonly name: string;
	readonly parent: number;
	readonly group: number;
	readonly session: number;
	readonly ticks: number;
};

function processes(): Map<number, Seen> | undefined {
	let names: string[];
	// biome-ignore lint/plugin/empty-fallback: without /proc (not Linux) nothing can be said of processes, which `undefined` says.
	try {
		names = readdirSync("/proc");
	} catch {
		return undefined;
	}
	const all = new Map<number, Seen>();
	for (const name of names) {
		if (!/^\d+$/.test(name)) continue;
		try {
			const stat = readFileSync(`/proc/${name}/stat`, "utf8");
			// After the name in parentheses, which may hold spaces: state, parent, group, session, … utime is the 12th.
			const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
			const ticks = [11, 12, 13, 14].reduce((sum, at) => sum + Number(fields[at]), 0);
			all.set(Number(name), {
				name: stat.slice(stat.indexOf("(") + 1, stat.lastIndexOf(")")),
				parent: Number(fields[1]),
				group: Number(fields[2]),
				session: Number(fields[3]),
				ticks,
			});
			// biome-ignore lint/plugin/silent-catch: a process that ended meanwhile is no longer one to list.
		} catch {}
	}
	return all;
}

function ioOf(pid: number): number {
	try {
		const io = readFileSync(`/proc/${pid}/io`, "utf8");
		const count = (name: string) => Number(new RegExp(`^${name}: (\\d+)$`, "m").exec(io)?.[1] ?? 0);
		return count("rchar") + count("wchar");
	} catch {
		return 0;
	}
}
