// What a finished branch left running: servers its agents started by hand (`setsid`, `nohup`, `&`) outlive the command
// that started them, and nothing else ends them. They end with the branch, before its worktree goes or is kept. Linux only:
// elsewhere /proc can't be read, and nothing is found.
import { readdirSync, readFileSync, readlinkSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { isGone } from "../shared/errors.ts";
import { leftOfSession } from "../shared/memory-group.ts";

/** How long the processes get between SIGTERM and SIGKILL, in ms. */
const GRACE = 5_000;

type Seen = { readonly parent: number; readonly group: number; readonly session: number; readonly start: string };

/**
 * Ends every process whose working folder is inside `worktree` (empty: none), also once it was set aside or deleted,
 * those session `session` left running, and all they started, however deep: SIGTERM, then SIGKILL after `GRACE`. Never
 * this server or what it runs under. Answers how many there were.
 */
export async function endLeftovers(worktree: string, session: string | null): Promise<number> {
	let ended = 0;
	// What one starts while it ends is found by the next look.
	for (let round = 0; round < 3; round++) {
		const found = await leftoversOf(worktree, session);
		if (found.size === 0) break;
		ended += found.size;
		signal(found, "SIGTERM");
		if (await gone(found, GRACE)) continue;
		signal(found, "SIGKILL");
		await gone(found, GRACE);
	}
	return ended;
}

async function leftoversOf(worktree: string, session: string | null): Promise<Map<number, Seen>> {
	const all = processes();
	const tree = new Set<number>(session === null ? [] : await leftOfSession(session));
	const roots = worktree === "" ? [] : [worktree, `${worktree}.removed`];
	for (const pid of all.keys()) {
		const cwd = cwdOf(pid).replace(/ \(deleted\)$/, "");
		if (roots.some((root) => cwd === root || cwd.startsWith(`${root}/`))) tree.add(pid);
	}
	// By its session or group too: one whose parent has ended stays in them.
	for (let size = -1; size < tree.size; ) {
		size = tree.size;
		for (const [pid, { parent, group, session }] of all)
			if (tree.has(parent) || tree.has(group) || tree.has(session)) tree.add(pid);
	}
	// A Pi started by hand in a worktree: what it runs under, and its own session and group.
	const server = all.get(process.pid);
	for (let pid = process.pid; pid > 0; pid = all.get(pid)?.parent ?? 0) tree.delete(pid);
	for (const [pid, { group, session }] of all)
		if (pid === 1 || group === server?.group || session === server?.session) tree.delete(pid);
	return new Map([...tree].flatMap((pid) => (all.has(pid) ? [[pid, all.get(pid)!] as const] : [])));
}

/** Sends `name` to each of `found` that is still that process. */
function signal(found: ReadonlyMap<number, Seen>, name: NodeJS.Signals): void {
	for (const [pid, seen] of found)
		if (statOf(pid)?.start === seen.start)
			try {
				process.kill(pid, name);
			} catch (error) {
				if (!isGone(error)) throw error;
			}
}

/** Waits up to `ms` until none of `found` runs; answers whether none does. */
async function gone(found: ReadonlyMap<number, Seen>, ms: number): Promise<boolean> {
	const left = () => [...found].some(([pid, seen]) => statOf(pid)?.start === seen.start);
	for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if (!left()) return true;
	return !left();
}

function processes(): Map<number, Seen> {
	const all = new Map<number, Seen>();
	let names: string[];
	try {
		names = readdirSync("/proc");
	} catch {
		// Not Linux: no process can be found.
		return all;
	}
	for (const name of names) {
		const seen = /^\d+$/.test(name) ? statOf(Number(name)) : undefined;
		if (seen !== undefined) all.set(Number(name), seen);
	}
	return all;
}

function statOf(pid: number): Seen | undefined {
	// biome-ignore lint/plugin/empty-fallback: a process that ended meanwhile has no state to read.
	try {
		const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
		// After the name in parentheses, which may hold spaces; a zombie has ended already.
		const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
		if (fields[0] === "Z") return undefined;
		return { parent: Number(fields[1]), group: Number(fields[2]), session: Number(fields[3]), start: fields[19]! };
	} catch {
		return undefined;
	}
}

function cwdOf(pid: number): string {
	// biome-ignore lint/plugin/empty-fallback: another user's process, or one that ended, has no folder we may read.
	try {
		return readlinkSync(`/proc/${pid}/cwd`);
	} catch {
		return "";
	}
}
