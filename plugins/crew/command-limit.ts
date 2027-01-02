// A command an agent runs without a `timeout` ends after a while, with a reason the agent reads: Pi Roam sets no limit,
// and one that hangs would keep the agent waiting for good. Any command, one with a long `timeout` too, ends once it has
// printed nothing while its processes did no work for a while (`../shared/activity.ts`): it hangs. While it works, the
// server hears so, as the agent's run shows no step meanwhile (`./watch.ts`). In a conversation that hands long work on
// (@ultimate's and Ultimate's above all projects), a command takes a minute at most, and its answer names the way instead.
import { randomUUID } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Context, described, num, withCancel } from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { type ConversationId, defineExtension } from "@earendil-works/pi-roam/v1/worker";
import { commandsOf, withArgument, workOf } from "../shared/activity.ts";
import type { CommandClock } from "../shared/command-clock.ts";
import { type Trace, traceable, traced, traceOf } from "../shared/command-trace.ts";
import { type ReadCommand, readCommand } from "../shared/command-words.ts";
import { crewPlugin } from "./plugin.ts";
import { NO_TESTS } from "./prompt.ts";

/** How long a command without a `timeout` may take, in seconds. */
const LIMIT = 600;
const MINUTES = LIMIT / 60;

/** How long a command may take, in seconds, where long work is handed on: quick reads, git and the like take seconds. */
const SHORT = 60;

/** How long a command may print nothing while its processes do no work, in ms. */
const IDLE = 20 * 60_000;

/** How often its processes are looked at, in ms. */
const LOOK = 60_000;

/** How often its steps are read, in ms: as often as its card's clock ticks. */
const STEPS = 1000;

/** The id of the files of the machine this Pi runs on (Pi Roam's `NodeExecutionEnv`). */
const HERE = "node:local";

const BEFORE = `Without a \`timeout\` a command ends after ${MINUTES} minutes: name a longer one, in seconds, for what takes long, such as a build, a whole test suite or a render.`;
const AFTER = `Ended after ${MINUTES} minutes, as no \`timeout\` was given. If it was just slow, run it again with a longer \`timeout\` (in seconds). If it hung, find out why first.`;
const HUNG = `Ended: for ${IDLE / 60_000} minutes it printed nothing, and its processes did no work (no CPU, no reading or writing), whatever its \`timeout\`. It hung: find out why before you run it again. Something that waits on purpose has to say so now and then, by printing.`;

const NAMED = (timeout: number) =>
	`Not run: a command here may take ${SHORT} seconds at most, and you named a \`timeout\` of ${timeout}. ${NO_TESTS}`;
const CUT = `Ended after ${SHORT} seconds, the most a command here may take. ${NO_TESTS}`;

/** How Pi Roam's own words for it begin. */
const timedOut = (seconds: number) => `Command timed out after ${seconds} seconds`;

/** Told while a command works, at most once a `LOOK`. */
export type Working = (conversation: ConversationKey) => void;

/** Whether a conversation hands long work on, and its commands take `SHORT` at most. */
export type HandsOn = (conversation: ConversationId, context: Context) => Promise<boolean>;

/** Pi Roam's `bash` with these limits, for every agent of this Pi, helpers and scripts in code mode too. */
export function commandLimit(working: Working, handsOn: HandsOn) {
	return defineExtension({
		name: crewPlugin.id("command-limit"),
		wraps: [
			{
				kind: "tool",
				tool: "bash",
				wrap: (bash) => {
					const parameters = bash.parameters as { readonly properties: object };
					const timeout = described(num(), `Timeout in seconds (${LIMIT} when left out)`);
					return {
						...bash,
						description: bash.description.replace("Optionally provide a timeout in seconds.", BEFORE),
						parameters: { ...parameters, properties: { ...parameters.properties, timeout } },
						execute: async (args, api, context) => {
							const given = args as { readonly timeout?: number; readonly command?: unknown };
							let spilled = "";
							let heard = Date.now();
							const watched: typeof api = {
								...api,
								output: (chunk, skipped) => {
									heard = Date.now();
									api.output(chunk, skipped);
								},
								diagnostic: (told) => {
									if (told.code === "full_output") spilled = told.message;
									return api.diagnostic(told);
								},
							};
							/** The answer of one that failed, with the output so far: a script sees no output of an error. */
							const ended = (message: string, code: string) => {
								const { text, truncated } = api.retainedOutput();
								const output = [text.trimEnd(), spilled, message].filter(Boolean).join("\n\n");
								return {
									isError: true,
									// 124 is what `timeout` exits with.
									structuredOutput: { output, truncated, exitCode: 124 },
									diagnostics: [{ severity: "error", code, message } as const],
								};
							};
							const short = await handsOn(api.conversationId, context);
							if (short && given.timeout !== undefined && given.timeout > SHORT)
								return ended(NAMED(given.timeout), "too_long");
							const timeout = short ? (given.timeout ?? SHORT) : (given.timeout ?? LIMIT);
							// For its card, which counts how long it runs and how long it may: Pi Roam's page knows neither.
							const clock: CommandClock = { startedAt: Date.now(), timeout };
							await api.details(clock, context);
							const command = typeof given.command === "string" ? given.command : "";
							// Which step runs, as bash says: only here, where its file can be read.
							const read =
								api.env?.id === HERE && process.platform !== "win32" ? readCommand(command) : undefined;
							const file =
								read !== undefined && traceable(read)
									? join(tmpdir(), `ultimate-steps-${randomUUID()}`)
									: undefined;
							const run = file === undefined ? command : traced(command, file);
							const steps = file === undefined ? undefined : follow(read!, file, clock, api, context);
							const { context: watching, cancel } = withCancel(context);
							let hung = false;
							const conversation = conversationKey(api.conversationId);
							const looking = look(
								run,
								() => heard,
								conversation,
								working,
								() => {
									hung = true;
									cancel();
								},
							);
							try {
								const ran = {
									...given,
									...(file === undefined ? {} : { command: run }),
									timeout,
								};
								return await bash.execute(ran, watched, watching);
							} catch (error) {
								if (hung && context.abortSignal?.aborted !== true) return ended(HUNG, "hung");
								const [before, more] = error instanceof Error ? error.message.split(timedOut(timeout)) : [];
								if (before !== "" || more === undefined) throw error;
								// A newer Pi Roam goes on, when the shell had ended and only what it left behind still ran.
								if (short && timeout === SHORT) return ended(CUT + more.replace(/^\./, ""), "too_long");
								if (given.timeout !== undefined) throw error;
								return ended(AFTER + more.replace(/^\./, ""), "timeout");
							} finally {
								clearInterval(looking);
								await steps?.end();
							}
						},
					};
				},
			},
		],
	});
}

/**
 * Reads the steps of `read`'s command that ran from `file` now and then, and gives them to its card with `clock`; `end` reads them a last
 * time, with when it was over, and removes the file. What fails there stops it and goes to the log: the command's own
 * result counts more than its card's marks.
 */
function follow(
	read: ReadCommand,
	file: string,
	clock: CommandClock,
	api: { details(value: CommandClock, context: Context): Promise<void> },
	context: Context,
) {
	let told = "";
	let failed = false;
	const tell = async (ended?: number) => {
		if (failed || context.abortSignal?.aborted === true) return;
		try {
			const written = await readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
				// Nothing ran yet, or a bash that can't trace ran it.
				if (error.code === "ENOENT") return "";
				throw error;
			});
			const trace: Trace | undefined = traceOf(read, written, clock.startedAt);
			const now = JSON.stringify(trace);
			if (trace === undefined || (now === told && ended === undefined)) return;
			told = now;
			await api.details({ ...clock, trace, ...(ended === undefined ? {} : { endedAt: ended }) }, context);
		} catch (error) {
			failed = true;
			console.warn("ultimate.crew: a command's steps can't be followed:", error);
		}
	};
	let reading = Promise.resolve();
	const reads = setInterval(() => {
		reading = reading.then(() => tell());
	}, STEPS);
	reads.unref();
	return {
		end: async () => {
			clearInterval(reads);
			const ended = Date.now() - clock.startedAt;
			await reading.then(() => tell(ended));
			await rm(file, { force: true });
		},
	};
}

/**
 * Looks at `command`'s processes now and then: `hung` once it printed nothing and they did no work for `IDLE`, `working`
 * while it does. One whose work can't be seen here, as on another machine, counts as working: nobody can tell.
 */
function look(
	command: string,
	heardAt: () => number,
	conversation: ConversationKey,
	working: Working,
	hung: () => void,
): ReturnType<typeof setInterval> {
	const before = new Set(commandsOf(process.pid));
	let roots: number[] = [];
	let work: string | undefined;
	let worked = Date.now();
	const looking = setInterval(() => {
		const now = Date.now();
		// Pi Roam runs it as `bash -c <command>`, a child of this worker, in a process session of its own; bash may have become
		// the one program it runs. Commands started beside it at the same time count with it: none is ended for another.
		if (roots.length === 0) {
			const started = commandsOf(process.pid).filter((pid) => !before.has(pid));
			const named = withArgument(started, (arg) => arg === command || arg.endsWith(`\n${command}`));
			roots = command !== "" && named.length > 0 ? named : started;
		}
		const seen = roots.length === 0 ? undefined : workOf(roots);
		if (seen !== work) worked = now;
		work = seen;
		const sign = Math.max(worked, heardAt());
		if (seen === undefined || now - sign < 2 * LOOK) working(conversation);
		else if (now - sign >= IDLE) hung();
	}, LOOK);
	looking.unref();
	return looking;
}
