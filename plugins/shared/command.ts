// Shell commands run for a plugin, each in a process group of its own that never outlives its run, and where systemd can
// do it with a memory limit of its own. A `lasting` one outlives a reload of the plugin that started it: the new code
// takes it over by its pid file, in the same server process.
import { spawn } from "node:child_process";
import { closeSync, openSync, readFileSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { workOf } from "./activity.ts";
import { settled } from "./errors.ts";
import { localEnv } from "./local-env.ts";
import { type CommandGroup, endsRather, limitCommand } from "./memory-group.ts";

/**
 * In ms: how long a command may run, how long it may print nothing (left out: as long as it runs), and how long it may
 * print nothing while its processes do no work either (`../shared/activity.ts`; left out: as long as it runs).
 */
type Limits = { readonly total: number; readonly silent?: number; readonly idle?: number };

/** How often an `idle` limit looks at the processes, in ms. */
const LOOK = 60_000;

/** The most characters of output kept, from the end. */
const TAIL = 4_000;

/**
 * Put before each command: a command that would succeed, whose last pipeline had a part before its last fail, fails
 * with that part's exit code (`npm test | tail` with failing tests). Not `pipefail`: there a reader that stops early
 * (`yes | head -1`) fails the whole by its writer's SIGPIPE (141), and a pipeline in an `&&` list ends the list. Here a
 * part's 141 counts only as SIGPIPE, as the last part succeeded. An explicit `exit` decides by itself. It holds for a
 * Mac's bash 3.2 too: no negative index there, and its `[[` changes `BASH_COMMAND`, so the trap copies it first.
 */
const PIPED =
	// biome-ignore lint/suspicious/noTemplateCurlyInString: bash expands them.
	'trap \'s=("${PIPESTATUS[@]}" "$?"); n=${#s[@]}; b=$BASH_COMMAND; if [[ ${s[n-1]} == 0 && $b != exit && $b != "exit "* ]]; then for c in "${s[@]:0:n-2}"; do [[ $c == 0 || $c == 141 ]] || { echo "A command before a pipe failed (exit $c); where that is meant, end that part with || true." >&2; exit "$c"; }; done; fi\' EXIT';

/** How long a stopped group gets between SIGTERM and SIGKILL. */
const GRACE = 2_000;

/** The most bytes a log keeps, so that a runaway command doesn't fill the disk. */
const LOG_BYTES = 50_000_000;

export type Ran = { readonly output: string } & (
	| { readonly ok: true }
	| { readonly ok: false; readonly reason: string }
);

/**
 * A lasting command under way, by its pid file. Every plugin's copy of this file, of any version, shares the map: keep
 * its shape, as older code may have put in what newer code takes over.
 */
type Lasting = {
	readonly command: string;
	readonly cwd: string;
	/** What its caller needs to go on where it was. */
	readonly about: string;
	readonly ended: Promise<Ran>;
	/** Who hears its output from now on, instead of whoever did. */
	readonly hear: (heard: ((text: string) => void) | undefined) => void;
	/** Ends it; resolves once it ended. */
	readonly stop: (reason: string) => Promise<unknown>;
};
const shared = globalThis as { [key: symbol]: Map<string, Lasting> | undefined };
const KEY = Symbol.for("ultimate.lasting-commands");
shared[KEY] ??= new Map();
const LASTING = shared[KEY];

/** The lasting command under way with pid file `pidFile`, in this server process. */
export const lastingAt = (pidFile: string): Pick<Lasting, "command" | "cwd" | "about"> | undefined =>
	LASTING.get(pidFile);

/** Whether `signal` fired because a reload replaced the code that waits: a lasting command goes on then. */
const isReload = (reason: unknown) => reason instanceof Error && reason.message.endsWith(": replaced by a reload");

/**
 * Runs `command` with bash in `cwd`. `signal` stops it and rejects. `pidFile` names its group while it runs, so that
 * the next server ends one a crash left behind (`endLeftover`). `lasting`: a reload that fires `signal` leaves it
 * running, and the next call with the same pid file and command takes it over, with its `about`. `log`: a file all of
 * its output goes to. `tmp`: its `TMPDIR`.
 */
export async function runCommand(
	command: string,
	options: {
		cwd: string;
		pidFile: string;
		signal: AbortSignal;
		limits: Limits;
		/** Bytes, where a command needs less than the usual limit. */
		memory?: number;
		/** Its share of the processor and the disk beside others' 100, where systemd sets its group; left out: 100. */
		weight?: number;
		onOutput?: (text: string) => void;
		lasting?: { readonly about: string };
		log?: string;
		/** Its `TMPDIR`, a folder that is there (`./scratch.ts`); left out: the server's. */
		tmp?: string | undefined;
	},
): Promise<Ran> {
	const { cwd, pidFile, signal, lasting, onOutput } = options;
	signal.throwIfAborted();
	const found = lasting === undefined ? undefined : LASTING.get(pidFile);
	if (found !== undefined && (found.command !== command || found.cwd !== cwd)) await found.stop("stopped");
	const running = found?.command === command && found.cwd === cwd ? found : start(command, options);
	running.hear(onOutput);
	let onAbort = () => {};
	const aborted = new Promise<never>((_, reject) => {
		onAbort = () => reject(signal.reason);
	});
	signal.addEventListener("abort", onAbort, { once: true });
	try {
		return await Promise.race([running.ended, aborted]);
	} catch (error) {
		if (!signal.aborted) throw error;
		if (lasting !== undefined && isReload(signal.reason)) running.hear(undefined);
		else await running.stop("stopped");
		throw signal.reason;
	} finally {
		signal.removeEventListener("abort", onAbort);
	}
}

/** Starts `command`; it ends by itself, its limits or `stop`, and then leaves nothing running. */
function start(
	command: string,
	{
		cwd,
		pidFile,
		limits,
		memory: most,
		weight,
		lasting,
		log,
		tmp,
	}: {
		cwd: string;
		pidFile: string;
		limits: Limits;
		memory?: number;
		weight?: number;
		lasting?: { about: string };
		log?: string;
		tmp?: string | undefined;
	},
): Lasting {
	const env = localEnv();
	delete env.NODE_ENV;
	delete env.NODE_OPTIONS;
	if (tmp !== undefined) env.TMPDIR = tmp;
	// The command starts only once its group is on record: without the line (the server died) `read` fails.
	const child = spawn("sh", ["-c", 'read -r _ || exit 1; exec bash -c "$1\n$0" </dev/null', command, PIPED], {
		cwd,
		env,
		detached: true,
		stdio: ["pipe", "pipe", "pipe"],
	});
	const exited = new Promise<string>((resolve) => {
		child.once("error", (error) => resolve(error.message));
		child.once("exit", (code, name) =>
			resolve(code === 0 ? "" : name === null ? `exit ${code}` : `ended by ${name}`),
		);
	});
	const closed = new Promise<void>((resolve) => child.once("close", () => resolve()));
	const { pid } = child;
	let heard: ((text: string) => void) | undefined;
	let stopped: string | undefined;
	let stopping: Promise<void> | undefined;
	const stop = (reason: string) => {
		stopped ??= reason;
		stopping ??= pid === undefined ? Promise.resolve() : endGroup(pid);
	};
	const ended = pid === undefined ? exited.then((reason) => ({ ok: false as const, reason, output: "" })) : runs(pid);
	const lasts: Lasting = {
		command,
		cwd,
		about: lasting?.about ?? "",
		ended,
		hear: (them) => {
			heard = them;
		},
		stop: (reason) => {
			stop(reason);
			return settled(ended);
		},
	};
	if (lasting !== undefined && pid !== undefined) LASTING.set(pidFile, lasts);
	return lasts;

	async function runs(pid: number): Promise<Ran> {
		let output = "";
		const file = log === undefined ? undefined : openSync(log, "w", 0o600);
		let left = LOG_BYTES;
		const keep = (text: string) => {
			if (file === undefined || left <= 0) return;
			const bytes = Buffer.from(text);
			try {
				writeSync(file, bytes.subarray(0, left));
				left -= bytes.length;
				if (left <= 0) writeSync(file, `\n[the log ends here: ${LOG_BYTES} bytes]\n`);
			} catch {
				left = 0;
			}
		};
		const minutes = (ms: number) => `${Math.round(ms / 6_000) / 10} minutes`;
		const total = setTimeout(() => stop(`stopped after ${minutes(limits.total)}`), limits.total);
		const quiet = limits.silent ?? limits.total;
		const silent = setTimeout(() => stop(`stopped: no output for ${minutes(quiet)}`), quiet);
		let signed = Date.now();
		let work: string | undefined;
		const idle = limits.idle;
		const looks =
			idle === undefined
				? undefined
				: setInterval(
						() => {
							const now = workOf([pid]);
							if (now === undefined || now !== work) signed = Date.now();
							work = now;
							if (Date.now() - signed >= idle)
								stop(`stopped: no output and no work of its processes for ${minutes(idle)}`);
						},
						Math.min(LOOK, idle),
					);
		looks?.unref();
		const onOutput = (text: string) => {
			keep(text);
			heard?.(text);
			output = (output + text).slice(-TAIL);
			silent.refresh();
			signed = Date.now();
		};
		child.stdout.setEncoding("utf8").on("data", onOutput);
		child.stderr.setEncoding("utf8").on("data", onOutput);
		child.stdin.on("error", () => {});
		let memory: CommandGroup | undefined;
		try {
			writeFileSync(pidFile, `${pid} ${identity(pid)}`);
			endsRather(process.pid, pid);
			// Without a limit it runs all the same.
			// biome-ignore lint/plugin/empty-fallback: without a limit it runs all the same; the whole group's limit still holds.
			memory = await limitCommand(pid, most, weight).catch(() => undefined);
			child.stdin.end("\n");
			const failure = await exited;
			const told = memory?.told() ?? "";
			clearTimeout(total);
			clearTimeout(silent);
			clearInterval(looks);
			// What the command left running in its group goes with it.
			await (stopping ?? endGroup(pid));
			// A process that left the group may hold the pipes open.
			await Promise.race([closed, sleep(1_000, undefined, { ref: false })]);
			if (told !== "") onOutput(`\n${told}\n`);
			const reason = stopped ?? failure;
			return reason === "" ? { ok: true, output: output.trim() } : { ok: false, reason, output: output.trim() };
		} finally {
			clearTimeout(total);
			clearTimeout(silent);
			clearInterval(looks);
			await endGroup(pid);
			memory?.leave();
			child.stdout.destroy();
			child.stderr.destroy();
			if (file !== undefined) closeSync(file);
			if (LASTING.get(pidFile) === lasts) LASTING.delete(pidFile);
			rmSync(pidFile, { force: true });
		}
	}
}

/** Ends the group `pidFile` names, left by a server that crashed; a process that only took over its id is left alone. */
export async function endLeftover(pidFile: string): Promise<void> {
	// Under way in this process, taken over by nobody.
	const lasting = LASTING.get(pidFile);
	if (lasting !== undefined) return void (await lasting.stop("stopped"));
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
	// biome-ignore lint/plugin/empty-fallback: ESRCH: none of it is left; EPERM: what has its id now is no process of ours.
	try {
		process.kill(-pid, signal);
		return true;
	} catch {
		return false;
	}
}

/** What tells process `pid` from a later one with its id: the boot and its start; empty where that can't be read. */
function identity(pid: number): string {
	// biome-ignore lint/plugin/empty-fallback: a process that has ended has no start to read; empty is what callers compare.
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
