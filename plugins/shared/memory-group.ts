// A memory limit for a session, and for each command a plugin runs: processes that already run are moved into a systemd
// scope of their own beside the Pi's. One that grows without end then ends there, not the Pi with all its sessions. It
// needs Linux and a Pi that systemd runs for its user; anywhere else, and when systemd refuses, nothing is moved and
// nothing is said.
import { execFile, spawn } from "node:child_process";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { totalmem } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { ignoring, isMissing } from "./errors.ts";

const GB = 2 ** 30;
/** What a command, or all of a session's commands together, may use: 40 % of the machine's memory in whole GB, at least 4. */
const LIMIT = Math.max(4, Math.floor((totalmem() / GB) * 0.4)) * GB;
/** The swap it may use besides: without a limit it would fill that first. */
const SWAP = 2 * GB;
/** What a session's worker may use beside its commands. */
const WORKER = GB;

/** How long systemd may take to answer, and then to move the processes, in ms. */
const ANSWER = 2_000;
const MOVE = 1_000;

/** How much is added to a process's score, of 1000, by which the kernel picks what it ends when memory runs out. */
const MORE = 200;

const PREFIX = "ultimate-memory-";
const FILES = "/sys/fs/cgroup";

/** Has the kernel rather end `pid`, or what it starts from now on, than the server `server` when memory runs out. */
export function endsRather(server: number, pid: number): void {
	try {
		const score = Number(readFileSync(`/proc/${server}/oom_score_adj`, "utf8"));
		writeFileSync(`/proc/${pid}/oom_score_adj`, String(Math.min(1_000, score + MORE)));
		// biome-ignore lint/plugin/silent-catch: not Linux, or it has ended: then there is nothing to rank.
	} catch {}
}

/** The two halves of a session's group. */
const OWN = "session";
const COMMANDS = "commands";

/**
 * Moves this process, a session's worker, and all it started into a group of their own, unless they are in one. In it
 * the commands have the limit, those the worker starts until `signal` aborts too: while the memory of a process that the
 * kernel ended isn't free yet, it goes on with the next one in the same group, which must not be the worker.
 */
export async function limitSession(session: string, signal: AbortSignal | undefined): Promise<void> {
	endsRather(process.ppid, process.pid);
	const before = groupOf(process.pid);
	// No control groups, as on a Mac: there is nothing to move, nor any /proc to look for what to move.
	if (before === "") return;
	const name = nameOf(process.pid);
	const moves = !before.includes(`/${name}`);
	const known = new Set([process.pid]);
	if (moves) {
		startedBy(known, before);
		const about = aboutSession(session);
		if (!(await move({ name, about, limit: LIMIT + WORKER, divided: true, pids: [process.pid] }))) return;
	}
	const path = `${FILES}${groupOf(process.pid).replace(new RegExp(`/${OWN}$`), "")}`;
	// Told while it starts, and it is there once `spawn` has returned.
	const onSpawn = () => queueMicrotask(() => void clear(path, OWN));
	if (signal?.aborted !== true) {
		subscribe("child_process", onSpawn);
		signal?.addEventListener("abort", () => unsubscribe("child_process", onSpawn), { once: true });
	}
	await divide(path);
	if (moves) await moveAll(path, () => startedBy(known, before));
}

const aboutSession = (session: string) => `Ultimate: session ${session}`;

/**
 * What runs in the commands of session `session`'s groups (one for each worker it had) that none of its workers started,
 * however deep: what its agents' commands left running, detached or not. Empty where there are no such groups.
 */
export async function leftOfSession(session: string): Promise<number[]> {
	let shown: string;
	// biome-ignore lint/plugin/empty-fallback: without systemd's user manager there are no groups, so nothing is in one.
	try {
		const args = ["--user", "show", `${PREFIX}*.scope`, "-p", "Description", "-p", "ControlGroup"];
		shown = (await promisify(execFile)("systemctl", args, { env: busEnv(), timeout: ANSWER })).stdout;
	} catch {
		return [];
	}
	const found: number[] = [];
	for (const unit of shown.split("\n\n")) {
		const field = (name: string) => new RegExp(`^${name}=(.*)$`, "m").exec(unit)?.[1] ?? "";
		const group = field("ControlGroup");
		if (field("Description") !== aboutSession(session) || group === "") continue;
		const pidsOf = (half: string) => {
			// biome-ignore lint/plugin/empty-fallback: a group that was never divided, or ended meanwhile, has no such half.
			try {
				const listed = readFileSync(join(FILES, group, half, "cgroup.procs"), "utf8");
				return listed
					.split("\n")
					.filter((pid) => pid !== "")
					.map(Number);
			} catch {
				return [];
			}
		};
		const workers = new Set(pidsOf(OWN));
		for (const pid of pidsOf(COMMANDS)) {
			let up = statOf(pid)?.parent ?? 0;
			for (let depth = 0; up > 1 && !workers.has(up) && depth < 100; depth++) up = statOf(up)?.parent ?? 0;
			if (!workers.has(up)) found.push(pid);
		}
	}
	return found;
}

const busEnv = () => ({ XDG_RUNTIME_DIR: `/run/user/${process.getuid?.()}`, ...process.env });

/** Leaves the worker alone in one half of the group at `path`, and gives the other the limit. */
async function divide(path: string): Promise<void> {
	try {
		for (const half of [OWN, COMMANDS]) await mkdir(join(path, half), { recursive: true });
		await writeFile(join(path, OWN, "cgroup.procs"), String(process.pid));
		// Only a group without processes of its own can give its halves limits.
		await clear(path, ".");
		await clear(path, OWN);
		await writeFile(join(path, "cgroup.subtree_control"), "+memory");
		await writeFile(join(path, COMMANDS, "memory.max"), String(LIMIT));
		// What was started before there were halves to move it between.
		await clear(path, OWN);
		// biome-ignore lint/plugin/silent-catch: then the limit of the whole group holds for all of it.
	} catch {}
}

/** Moves all but the worker from `half` to the commands. */
function clear(path: string, half: string): Promise<void> {
	return moveAll(path, async () => {
		const listed = (await readFile(join(path, half, "cgroup.procs"), "utf8").catch(ignoring(isMissing))) ?? "";
		return listed.split("\n").filter((pid) => pid !== "" && pid !== String(process.pid));
	});
}

/** Moves what `list` names to the commands of the group at `path`, until it names nothing. */
async function moveAll(path: string, list: () => Promise<readonly string[]> | readonly string[]): Promise<void> {
	// A move takes the kernel some milliseconds, in which a command may have started more.
	for (let tries = 0; tries < 20; tries++) {
		const pids = await list();
		if (pids.length === 0) return;
		// One that has ended meanwhile can't be moved.
		// biome-ignore lint/plugin/silent-catch: one that has ended meanwhile can't be moved, and needs not be.
		for (const pid of pids) await writeFile(join(path, COMMANDS, "cgroup.procs"), pid).catch(() => {});
	}
}

/** A command's group. */
export type CommandGroup = {
	/** What to tell when the system ended one of its processes for its memory; empty: it didn't. */
	readonly told: () => string;
	/** Lets the group go; what still runs in it stays. */
	readonly leave: () => void;
};

/**
 * Moves `pid`, which hasn't started its command yet, into a group of its own of `limit` bytes, with `weight` of the processor
 * and the disk beside others' 100; `undefined`: it stays where it is.
 */
export async function limitCommand(pid: number, limit = LIMIT, weight?: number): Promise<CommandGroup | undefined> {
	if (homeOf() === undefined) return undefined;
	// The group and its count of ended processes go with its last process: this one stays until the count is read, and ends
	// with the server.
	const holder = spawn("cat", { cwd: "/", stdio: ["pipe", "ignore", "ignore"] });
	holder.on("error", () => {});
	holder.stdin.on("error", () => {});
	const leave = () => void holder.stdin.end();
	const kept = holder.pid;
	const scope = { name: nameOf(pid), about: "Ultimate: a command", limit, divided: false, weight };
	if (kept === undefined || !(await move({ ...scope, pids: [pid, kept] }))) {
		leave();
		return undefined;
	}
	return { told: () => toldOf(killsOf(kept), "this command's"), leave };
}

/** How often the system ended a process of a group, and how often because the group was at its limit, of `limit` bytes. */
type Kills = { readonly ended: number; readonly full: number; readonly limit: number };

/** Of this session's group; `undefined`: it has none. */
export function sessionKills(): Kills | undefined {
	return killsOf(process.pid);
}

/** What to tell of the kills since `before`; empty: there was none. */
export function killsSince(before: Kills | undefined): string {
	const now = sessionKills();
	if (now === undefined) return "";
	const { ended, full } = before ?? { ended: 0, full: 0 };
	return toldOf({ ...now, ended: now.ended - ended, full: now.full - full }, "this session's");
}

function toldOf(kills: Kills | undefined, whose: string): string {
	if (kills === undefined || kills.ended <= 0) return "";
	const why =
		kills.full > 0
			? `together they reached the memory limit of ${Math.round((kills.limit / GB) * 10) / 10} GB`
			: "the machine ran out of memory";
	return `The system ended ${kills.ended === 1 ? "one" : kills.ended} of ${whose} processes: ${why}.`;
}

function killsOf(pid: number): Kills | undefined {
	const group = new RegExp(`^.*/${PREFIX}[^/]+`).exec(groupOf(pid))?.[0];
	if (group === undefined) return undefined;
	// biome-ignore lint/plugin/empty-fallback: a group that ended with its command has nothing left to tell, which `undefined` says.
	try {
		// What happens in its halves counts here too.
		const events = readFileSync(`${FILES}${group}/memory.events`, "utf8");
		const count = (name: string) => Number(new RegExp(`^${name} (\\d+)$`, "m").exec(events)?.[1] ?? 0);
		const half = `${FILES}${group}/${COMMANDS}/memory.max`;
		const own = existsSync(half) ? Number(readFileSync(half, "utf8")) : Number.NaN;
		// "max" where the half got no limit of its own: that of the whole group holds.
		const limit = Number.isNaN(own) ? Number(readFileSync(`${FILES}${group}/memory.max`, "utf8")) : own;
		return { ended: count("oom_kill"), full: count("oom"), limit };
	} catch {
		return undefined;
	}
}

/** The path of `pid`'s control group; empty where there are none. */
function groupOf(pid: number): string {
	// biome-ignore lint/plugin/empty-fallback: a process that ended, or no control groups: empty is what callers take for none.
	try {
		return /^0::(\/.*)$/m.exec(readFileSync(`/proc/${pid}/cgroup`, "utf8"))?.[1] ?? "";
	} catch {
		return "";
	}
}

/** The unit of the user's systemd this process runs in, and its slice; `undefined`: there is none, or it has a limit of ours. */
function homeOf(): { readonly slice: string; readonly unit: string } | undefined {
	const group = groupOf(process.pid);
	const found = /\/user@\d+\.service\/(?:.+\/)?([^/]+\.slice)\/([^/]+\.(?:service|scope))(?:\/|$)/.exec(group);
	// A Pi that an agent started stays within that agent's limit.
	if (found === null || found[2]!.startsWith(PREFIX) || !existsSync(`${FILES}${group}/memory.max`)) return undefined;
	return { slice: found[1]!, unit: found[2]! };
}

/** Named by the process and when it started, so that no later process with its id finds its group. */
const nameOf = (pid: number) => `${PREFIX}${pid}-${statOf(pid)?.started}.scope`;

type Stat = { readonly parent: number; readonly session: number; readonly started: string };

function statOf(pid: number): Stat | undefined {
	// biome-ignore lint/plugin/empty-fallback: a process that ended meanwhile has no state to read.
	try {
		const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
		// After the name in parentheses, which may hold spaces.
		const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
		return { parent: Number(fields[1]), session: Number(fields[3]), started: fields[19]! };
	} catch {
		return undefined;
	}
}

/** What those in `known` started that runs in `group`, however deep; adds it to them. */
function startedBy(known: Set<number>, group: string): string[] {
	const all = readdirSync("/proc").flatMap((each) => {
		const stat = /^\d+$/.test(each) ? statOf(Number(each)) : undefined;
		return stat === undefined ? [] : [{ pid: Number(each), ...stat }];
	});
	for (let size = 0; size < known.size; ) {
		size = known.size;
		// By its session too, which tells of one whose parent has ended: Pi Roam starts each command in a session of its own.
		for (const { pid, parent, session } of all) if (known.has(parent) || known.has(session)) known.add(pid);
	}
	const here = all.filter(({ pid }) => pid !== process.pid && known.has(pid) && groupOf(pid) === group);
	return here.map(({ pid }) => String(pid));
}

/** Moves `pids` into the new scope `name`, `divided`: one we may divide, and answers whether they are there. */
async function move({
	name,
	about,
	limit,
	divided,
	weight,
	pids,
}: {
	name: string;
	about: string;
	limit: number;
	divided: boolean;
	weight?: number | undefined;
	pids: readonly number[];
}): Promise<boolean> {
	const home = homeOf();
	if (home === undefined) return false;
	const properties = [
		["Description", "s", about],
		["Slice", "s", home.slice],
		["PIDs", "au", pids.length, ...pids],
		["MemoryMax", "t", limit],
		["MemorySwapMax", "t", SWAP],
		// Only the process the kernel picks ends, not all of the group.
		["OOMPolicy", "s", "continue"],
		...(weight === undefined
			? []
			: [
					["CPUWeight", "t", weight],
					["IOWeight", "t", weight],
				]),
		["Delegate", "b", divided],
		["CollectMode", "s", "inactive-or-failed"],
		// Whoever stops the Pi's unit stops this too, as if it were still in there. A service also ends what is left in it when
		// its main process ends; a scope doesn't.
		[home.unit.endsWith(".service") ? "BindsTo" : "PartOf", "as", 1, home.unit],
	];
	const manager = ["org.freedesktop.systemd1", "/org/freedesktop/systemd1", "org.freedesktop.systemd1.Manager"];
	const args = [name, "fail", properties.length, ...properties.flat(), 0].map(String);
	// biome-ignore lint/plugin/empty-fallback: without systemd's user manager there is no group to make; the caller runs it without one.
	try {
		await promisify(execFile)(
			"busctl",
			["--user", "call", ...manager, "StartTransientUnit", "ssa(sv)a(sa(sv))", ...args],
			{ env: busEnv(), timeout: ANSWER },
		);
	} catch {
		return false;
	}
	// It answers before it moved them.
	for (const end = Date.now() + MOVE; Date.now() < end; await sleep(2))
		if (groupOf(pids[0]!).includes(`/${name}`)) return true;
	return false;
}
