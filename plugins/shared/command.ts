// Shell commands run for a plugin, each in a process group of its own that never outlives its run, and where systemd can
// do it with a memory limit of its own.
import { spawn } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { localEnv } from "./local-env.ts";
import { type CommandGroup, endsRather, limitCommand } from "./memory-group.ts";

/** In ms: how long a command may run, and how long it may print nothing (left out: as long as it runs). */
type Limits = { readonly total: number; readonly silent?: number };

/** The most characters of output kept, from the end. */
const TAIL = 4_000;

/** How long a stopped group gets between SIGTERM and SIGKILL. */
const GRACE = 2_000;

export type Ran = { readonly output: string } & (
	| { readonly ok: true }
	| { readonly ok: false; readonly reason: string }
);

/**
 * Runs `command` with bash in `cwd`. `signal` stops it and rejects. `pidFile` names its group while it runs, so that
 * the next server ends one a crash left behind (`endLeftover`).
 */
export async function runCommand(
	command: string,
	{
		cwd,
		pidFile,
		signal,
		limits,
		memory: most,
		onOutput: heard,
	}: {
		cwd: string;
		pidFile: string;
		signal: AbortSignal;
		limits: Limits;
		/** Bytes, where a command needs less than the usual limit. */
		memory?: number;
		onOutput?: (text: string) => void;
	},
): Promise<Ran> {
	signal.throwIfAborted();
	const env = localEnv();
	delete env.NODE_ENV;
	delete env.NODE_OPTIONS;
	// The command starts only once its group is on record: without the line (the server died) `read` fails.
	const child = spawn("sh", ["-c", 'read -r _ || exit 1; exec bash -c "$0" </dev/null', command], {
		cwd,
		env,
		detached: true,
		stdio: ["pipe", "pipe", "pipe"],
	});
	const ended = new Promise<string>((resolve) => {
		child.once("error", (error) => resolve(error.message));
		child.once("exit", (code, name) =>
			resolve(code === 0 ? "" : name === null ? `exit ${code}` : `ended by ${name}`),
		);
	});
	const closed = new Promise<void>((resolve) => child.once("close", () => resolve()));
	const { pid } = child;
	if (pid === undefined) return { ok: false, reason: await ended, output: "" };
	let output = "";
	let stopped: string | undefined;
	let stopping: Promise<void> | undefined;
	const stop = (reason: string) => {
		stopped ??= reason;
		stopping ??= endGroup(pid);
	};
	const minutes = (ms: number) => `${Math.round(ms / 6_000) / 10} minutes`;
	const total = setTimeout(() => stop(`stopped after ${minutes(limits.total)}`), limits.total);
	const quiet = limits.silent ?? limits.total;
	const silent = setTimeout(() => stop(`stopped: no output for ${minutes(quiet)}`), quiet);
	const onAbort = () => stop("stopped");
	const onOutput = (text: string) => {
		heard?.(text);
		output = (output + text).slice(-TAIL);
		silent.refresh();
	};
	child.stdout.setEncoding("utf8").on("data", onOutput);
	child.stderr.setEncoding("utf8").on("data", onOutput);
	child.stdin.on("error", () => {});
	let memory: CommandGroup | undefined;
	signal.addEventListener("abort", onAbort, { once: true });
	try {
		writeFileSync(pidFile, `${pid} ${identity(pid)}`);
		endsRather(process.pid, pid);
		// Without a limit it runs all the same.
		memory = await limitCommand(pid, most).catch(() => undefined);
		child.stdin.end("\n");
		const failure = await ended;
		const told = memory?.told() ?? "";
		clearTimeout(total);
		clearTimeout(silent);
		// What the command left running in its group goes with it.
		await (stopping ?? endGroup(pid));
		// A process that left the group may hold the pipes open.
		await Promise.race([closed, sleep(1_000, undefined, { ref: false })]);
		signal.throwIfAborted();
		if (told !== "") {
			heard?.(`\n${told}\n`);
			output = `${output.trimEnd()}\n${told}`;
		}
		const reason = stopped ?? failure;
		return reason === "" ? { ok: true, output: output.trim() } : { ok: false, reason, output: output.trim() };
	} finally {
		clearTimeout(total);
		clearTimeout(silent);
		signal.removeEventListener("abort", onAbort);
		await endGroup(pid);
		memory?.leave();
		child.stdout.destroy();
		child.stderr.destroy();
		rmSync(pidFile, { force: true });
	}
}

/** Ends the group `pidFile` names, left by a server that crashed; a process that only took over its id is left alone. */
export async function endLeftover(pidFile: string): Promise<void> {
	let line: string;
	try {
		line = readFileSync(pidFile, "utf8");
	} catch {
		return;
	}
	const [pid, started = ""] = line.split(" ");
	const group = Number(pid);
	if (Number.isSafeInteger(group) && group > 1 && started !== "") {
		const now = identity(group);
		// Without its first process the group may still have others, and no new process takes its id while it does.
		const left = now === "" && started.startsWith(`${bootId()}:`);
		if (now === started || left) await endGroup(group);
	}
	rmSync(pidFile, { force: true });
}

/** Ends process group `pid`; resolves once nothing of it runs (or, unkillable, after five seconds). */
async function endGroup(pid: number): Promise<void> {
	if (!signalGroup(pid, "SIGTERM")) return;
	if (await gone(pid, GRACE)) return;
	signalGroup(pid, "SIGKILL");
	await gone(pid, 5_000);
}

async function gone(pid: number, ms: number): Promise<boolean> {
	for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) if (!signalGroup(pid, 0)) return true;
	return !signalGroup(pid, 0);
}

/** Whether group `pid` still had a process to signal. */
function signalGroup(pid: number, signal: NodeJS.Signals | 0): boolean {
	try {
		process.kill(-pid, signal);
		return true;
	} catch {
		return false;
	}
}

/** What tells process `pid` from a later one with its id: the boot and its start; empty where that can't be read. */
function identity(pid: number): string {
	try {
		const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
		// Field 22, counted after the name in parentheses, which may hold spaces.
		const start = stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
		return `${bootId()}:${start}`;
	} catch {
		return "";
	}
}

function bootId(): string {
	return readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
}
