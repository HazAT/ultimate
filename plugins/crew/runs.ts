// The test runs: each a persisted job outside any agent's run. A reload of this plugin leaves its command running, and the
// new code takes it over. One cut off by a restart is never run again, since its command may not be repeatable (or may
// have caused the restart): what is left of it is ended and its agent is told.
// Server code of this plugin only: it checks no caller.
import { existsSync, mkdirSync } from "node:fs";
import { open, readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import {
	arr,
	bool,
	EpochMs,
	type FacetHost,
	int,
	invalid,
	type JobHandle,
	map,
	method,
	nul,
	obj,
	oneOf,
	opt,
	type PiRoamPrincipal,
	reportError,
	SessionId,
	type Static,
	str,
	union,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { endLeftover, lastingAt, runCommand } from "../shared/command.ts";
import { deliver } from "../shared/deliver.ts";
import { ignoring, isMissing } from "../shared/errors.ts";
import { scratchIfAny } from "../shared/scratch.ts";
import { type TestEnd, TestResult } from "./contract.ts";
import { Cancelled, Started } from "./own.ts";
import { crewPlugin } from "./plugin.ts";
import { RunId } from "./running.ts";
import { endText } from "./words.ts";

/** How long a run may take when its agent names no limit, in seconds. */
const LIMIT = 30 * 60;

/** How long a run may print nothing while its processes do no work either, in ms: then it hangs. */
const IDLE = 20 * 60_000;

/** How long logs stay, in ms. */
const LOG_AGE = 14 * 24 * 3_600_000;

/** The most characters of a run's output that people see while it runs: as many as its result has. */
const TAIL = 4_000;

const RunArgs = obj({
	run: RunId,
	session: SessionId,
	conversation: ConversationKey,
	command: str(),
	folder: str(),
	/** In seconds. */
	limit: int(),
	log: str(),
});

const Ended = obj({
	outcome: oneOf("passed", "failed", "cut-off"),
	reason: str(),
	command: str(),
	folder: str(),
	ms: int(),
	tail: str(),
	log: str(),
});

type RunRow = Static<typeof RunArgs>;
const TellArgs = obj({ run: RunArgs, end: union([Ended, nul()]) });

const RunJob = crewPlugin.job("run", {
	version: 1,
	args: RunArgs,
	result: Ended,
	// The run itself says what is left of one a restart cut off.
	persist: { resume: "rerun" },
});

/** Ends what a crash left of a run, then tells its conversation; `end: null` tells nobody (it was cancelled). */
const TellJob = crewPlugin.job("tell", {
	version: 1,
	args: TellArgs,
	result: obj({}),
	persist: { resume: "rerun" },
});

export const TestRuns = crewPlugin.local("runs", {
	version: 6, // `cancel` without `run` refuses several, unless `all`; it names the runs it stopped
	params: {},
	members: {
		/** Starts a run; the same `call` of a session again answers the run it started, while that runs. */
		start: method(
			obj({
				session: SessionId,
				conversation: ConversationKey,
				call: str(),
				command: str(),
				folder: str(),
				timeout: opt(int()),
			}),
			Started,
		),
		/** How many of `session`'s are under way, or ended with their result not told yet. */
		running: method(obj({ session: SessionId }), obj({ running: int() })),
		/** The sessions with one under way, each with when its oldest one started. */
		since: map(EpochMs),
		/** All that `running` counts, in the order they started. */
		now: arr(obj({ run: RunArgs, ended: bool() })),
		/** The end of what run `run` of `session` printed so far; `null`: no such run is under way. */
		output: method(obj({ session: SessionId, run: RunId }), union([str(), nul()])),
		/**
		 * Ends run `run` of `session`, or without it the one that is going, and resolves once their processes are gone;
		 * without `run` it refuses when several are going, unless `all`. `by`: the person who stopped it, whom its agent is
		 * then told; without one it hears nothing. Answers how many it stopped, and which.
		 */
		cancel: method(obj({ session: SessionId, run: opt(RunId), all: opt(bool()), by: opt(str()) }), Cancelled),
	},
});

const pidFileOf = (log: string) => `${log}.pid`;

export function serveRuns(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(TestRuns, (_params, self) => {
		const runtime = self.registry(ServerRuntime);
		// Outside the Pi's own folders, which are hidden from sessions' files.
		const folder = () => join(runtime.value.home, ".local", "share", "ultimate-crew", "tests");

		/** Runs being cancelled: one that ends by itself in that moment is not reported either. */
		const cancelled = new Set<RunId>();
		/** Who stopped a run, by its id. */
		const stoppedBy = new Map<RunId, string>();
		/** The end of what each run printed so far. */
		const printed = new Map<RunId, string>();
		const forget = (run: RunId) => {
			cancelled.delete(run);
			stoppedBy.delete(run);
			printed.delete(run);
		};

		const tells: JobHandle<Static<typeof TellArgs>, unknown, undefined> = self.job(TellJob, {
			run: async ({ run, end }, ctx) => {
				await endLeftover(pidFileOf(run.log));
				if (end === null) {
					forget(run.run);
					return {};
				}
				await deliver(
					{
						session: run.session,
						conversation: run.conversation,
						id: `test:${run.run}`,
						text: endText(end),
						entry: { kind: TestResult.kind, data: end },
						whenBusy: "steer",
						archived: "wait",
					},
					{ plugin: crewPlugin.name, name: "Test" },
					ctx,
				);
				forget(run.run);
				return {};
			},
			// Cut off by crashes, which say nothing about the message: it still has to arrive.
			finish: (outcome, tx) => {
				if (outcome.kind === "failed") tx.start(tells, outcome.args, { key: outcome.args.run.run });
			},
		});

		const runs = self.job(RunJob, {
			run: async (args, ctx) => {
				const heard = (text: string) => printed.set(args.run, ((printed.get(args.run) ?? "") + text).slice(-TAIL));
				const { command, folder, log } = args;
				if (lastingAt(pidFileOf(log))?.command === command) heard(await tailOf(log));
				// Begun before a restart: it doesn't run again.
				else if (existsSync(log)) {
					await endLeftover(pidFileOf(log));
					return { outcome: "cut-off", reason: "", command, folder, log, ms: 0, tail: "" } as const;
				}
				return runTest(args, ctx.abortSignal ?? new AbortController().signal, heard);
			},
			finish: (outcome, tx) => {
				const { args } = outcome;
				const start = (end: TestEnd | null) => void tx.start(tells, { run: args, end }, { key: args.run });
				if (cancelled.has(args.run)) return start(null);
				if (outcome.kind === "done") return start(outcome.result);
				const { error } = outcome;
				const { command, folder, log } = args;
				const end = { command, folder, log, ms: 0, tail: "" };
				if (error.kind === "aborted" && error.reason === "abort") {
					const by = stoppedBy.get(args.run);
					if (by === undefined) return start(null);
					const tail = plain(printed.get(args.run) ?? "").trim();
					return start({ ...end, outcome: "cut-off", reason: by, ms: Date.now() - startOf(args.run), tail });
				}
				start(
					error.kind === "threw"
						? { ...end, outcome: "failed", reason: `it could not run: ${error.error.message}` }
						: { ...end, outcome: "cut-off", reason: "" },
				);
			},
		});

		return {
			start: async ({ session, call, timeout, ...args }, ctx) => {
				const key = `${session}:${call}`;
				const known = runs.running.value.find((entry) => entry.phase !== "blocked" && entry.key === key);
				if (known !== undefined && known.phase !== "blocked") return { run: known.args.run, log: known.args.log };
				const run = uuidv7() as string as RunId;
				mkdirSync(folder(), { recursive: true, mode: 0o700 });
				void dropOldLogs(folder()).catch((error) => reportError("crew: removing old test logs", error, ctx));
				const log = join(folder(), `${run}.log`);
				await runs.start({ ...args, session, run, log, limit: timeout ?? LIMIT }, ctx, { key });
				return { run, log };
			},
			running: async ({ session }) => {
				const under = runs.running.value.filter((run) => run.phase !== "blocked" && run.args.session === session);
				const untold = tells.running.value.filter(
					(tell) => tell.phase !== "blocked" && tell.args.run.session === session,
				);
				return { running: under.length + untold.length };
			},
			since: self.derive([runs.running], ([entries]) => {
				const since: Record<SessionId, EpochMs> = {};
				// In start order.
				for (const entry of entries)
					if (entry.phase !== "blocked") since[entry.args.session] ??= startOf(entry.args.run);
				return since;
			}),
			now: self.derive([runs.running, tells.running], ([under, untold]) =>
				[
					...untold.flatMap((tell) =>
						tell.phase === "blocked" || tell.args.end === null ? [] : [{ run: tell.args.run, ended: true }],
					),
					...under.flatMap((run) => (run.phase === "blocked" ? [] : [{ run: run.args, ended: false }])),
				].sort((a, b) => startOf(a.run.run) - startOf(b.run.run)),
			),
			output: async ({ session, run }) =>
				runs.running.value.some(
					(entry) => entry.phase !== "blocked" && entry.args.run === run && entry.args.session === session,
				)
					? plain(printed.get(run) ?? "")
					: null,
			cancel: async ({ session, run, all, by }, ctx) => {
				const found = runs.running.value.flatMap((entry) =>
					entry.phase === "running" &&
					entry.args.session === session &&
					(run === undefined || entry.args.run === run)
						? [{ id: entry.id, run: entry.args.run, command: entry.args.command }]
						: [],
				);
				if (run === undefined && all !== true && found.length > 1)
					throw invalid(
						"args",
						`crew: ${found.length} test runs are going, so cancel without \`run\` stops none of them. Call it again with the \`run\` to stop, once for each: ${found.map((each) => `${each.run} (${JSON.stringify(each.command)})`).join(", ")}`,
					);
				for (const each of found) {
					if (by === undefined) cancelled.add(each.run);
					else stoppedBy.set(each.run, by);
				}
				await Promise.all(found.map(({ id }) => runs.abort(id, ctx)));
				return { cancelled: found.length, runs: found.map(({ run, command }) => ({ run, command })) };
			},
		};
	});
}

/** When run `run` started: its id is a UUIDv7, which begins with its time. */
export const startOf = (run: RunId) => Number.parseInt(run.replace("-", "").slice(0, 12), 16) as EpochMs;

/** What a terminal would show of `text`: without its codes, and of a line written over again and again the last. */
const plain = (text: string) =>
	stripVTControlCharacters(text)
		.split("\n")
		.map((line) => line.slice(line.lastIndexOf("\r", line.length - 2) + 1))
		.join("\n");

/** Runs one test to its end, or takes over the one a reload left running; all it prints goes into its log, and to `heard`. */
async function runTest(
	{ run, command, folder, limit, log }: RunRow,
	signal: AbortSignal,
	heard: (text: string) => void,
): Promise<TestEnd> {
	const ran = await runCommand(command, {
		cwd: folder,
		pidFile: pidFileOf(log),
		signal,
		limits: { total: limit * 1_000, idle: IDLE },
		onOutput: heard,
		lasting: { about: run },
		log,
		// A branch's worktree has a scratch folder of its own, which goes with it; elsewhere it runs with the server's.
		tmp: scratchIfAny(folder),
	});
	return {
		outcome: ran.ok ? "passed" : "failed",
		reason: ran.ok ? "" : ran.reason,
		command,
		folder,
		ms: Date.now() - startOf(run),
		tail: plain(ran.output),
		log: existsSync(log) ? log : "",
	};
}

/** The end of what log `log` holds so far. */
async function tailOf(log: string): Promise<string> {
	// No log yet: nothing was written.
	const file = await open(log).catch(ignoring(isMissing));
	if (file === undefined) return "";
	try {
		const { size } = await file.stat();
		const bytes = Buffer.alloc(Math.min(size, TAIL * 4));
		await file.read(bytes, 0, bytes.length, size - bytes.length);
		return bytes.toString("utf8");
	} finally {
		await file.close();
	}
}

async function dropOldLogs(folder: string): Promise<void> {
	for (const name of await readdir(folder)) {
		const path = join(folder, name);
		if (name.endsWith(".log") && Date.now() - (await stat(path)).mtimeMs > LOG_AGE) await rm(path, { force: true });
	}
}
