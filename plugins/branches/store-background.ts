// The store's background checks: the loop that queues a run when one is due and starts it once the lander is idle, the
// job that runs it, and who hears of it: the project's @ultimate, woken when they begin to fail, with a note when they pass
// again or a check is long silent.
import { readFile } from "node:fs/promises";
import {
	type Ctx,
	type EpochMs,
	epochNow,
	eq,
	idOf,
	type JobHandle,
	obj,
	type PiRoamPrincipal,
	query,
	reportError,
	type SessionId,
	sleep,
	str,
	type Tx,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { projectsHere } from "../agent/contract.server.ts";
import { duration } from "../shared/duration.ts";
import { answer, commitOf } from "../shared/git.ts";
import { thingIn } from "../shared/things.ts";
import { type Checked, runBackground } from "./background.ts";
import { type BackgroundRun, NO_BACKGROUND, RepositoryId, RepositoryKind } from "./contract.ts";
import { loggedIn } from "./log.ts";
import { BACKGROUND_FAILED, BACKGROUND_NOTE } from "./news.ts";
import { withoutFolders } from "./plain.ts";
import { branchesPlugin } from "./plugin.ts";
import { openIn } from "./rows.ts";
import { RERUN, type Store, unfinished } from "./store-context.ts";
import type { Reports } from "./store-reports.ts";
import { type BackgroundRow, BackgroundRuns, Repositories, type RepositoryRow } from "./tables.ts";

const BackgroundJob = branchesPlugin.job("background", {
	version: 1,
	args: obj({ repository: RepositoryId, run: str() }),
	result: obj({}),
	persist: RERUN,
});

/** How often the loop looks whether a run is due or can start, in ms. */
const LOOK = 30_000;
/** How many runs a repository keeps, with their logs. */
export const BACKGROUND_KEPT = 20;
/** The most characters of a failed check's output a message holds: about the last 150 lines. */
const TOLD = 12_000;
/** The most landings a message names. */
const NAMED = 20;
const HOUR = 60 * 60_000;

/** Index `by_repository`, newest first. */
export const runsOf = (repository: RepositoryId) =>
	query(BackgroundRuns)
		.where((row) => eq(row.repository, repository))
		.orderBy((row) => row.run, "desc");

export const runOf = ({
	run,
	commit,
	why,
	state,
	reason,
	steps,
	outputs,
	queuedAt,
	startedAt,
	endedAt,
}: BackgroundRow): BackgroundRun => ({ run, commit, why, state, reason, steps, outputs, queuedAt, startedAt, endedAt });

/** Whether `row`'s run waits or runs. */
const isOpen = ({ state }: Pick<BackgroundRow, "state">) => state === "waiting" || state === "running";

export function serveBackground(
	{ self, repositories, submissions, landings, background }: Store,
	{ tell }: Pick<Reports, "tell">,
) {
	const newest = async (tx: Tx, repository: RepositoryId, count = BACKGROUND_KEPT + 1) =>
		(await tx.page(background, runsOf(repository), count)).items;

	/** How many landed since `since`, up to `most`. */
	const landedSince = async (tx: Tx, repository: RepositoryId, since: number, most: number) => {
		let count = 0;
		for await (const { outcome, endedAt } of tx.rows(landings, loggedIn(repository, 0))) {
			if (endedAt <= since || count >= most) break;
			if (outcome === "landed") count++;
		}
		return count;
	};

	/** In `tx`: a run of `repository` waits, unless one waits or runs already, which is answered. */
	const queue = async (tx: Tx, repository: RepositoryId, why: string): Promise<BackgroundRow> => {
		const rows = await newest(tx, repository);
		const open = rows.find(isOpen);
		if (open !== undefined) return open;
		for (const old of rows.slice(BACKGROUND_KEPT - 1)) tx.delete(background, { run: old.run });
		const at = epochNow();
		const row: BackgroundRow = {
			run: uuidv7(),
			repository,
			commit: "",
			why,
			state: "waiting",
			reason: "",
			steps: [],
			outputs: [],
			logs: [],
			queuedAt: at,
			startedAt: 0 as EpochMs,
			endedAt: 0 as EpochMs,
		};
		tx.put(background, row);
		// What this write put in is no row yet that a read here finds.
		return (await startIfIdle(tx, repository, row)) ?? row;
	};

	/** In `tx`: the run that waits, `waiting` if given, starts unless the lander is at work; answers it as it starts. */
	const startIfIdle = async (
		tx: Tx,
		repository: RepositoryId,
		given?: BackgroundRow,
	): Promise<BackgroundRow | undefined> => {
		const waiting = given ?? (await newest(tx, repository, 2)).find(({ state }) => state === "waiting");
		if (waiting === undefined) return undefined;
		for await (const { landing } of tx.rows(submissions, openIn(repository))) if (landing === 1) return undefined;
		const started = { state: "running", startedAt: epochNow() } as const;
		tx.update(background, { run: waiting.run }, started);
		tx.start(runs, { repository, run: waiting.run }, { key: repository });
		return { ...waiting, ...started };
	};

	/** What is due by `settings` now, with the target at `tip`; empty: nothing. */
	const dueOf = async (tx: Tx, settings: RepositoryRow, tip: string): Promise<string> => {
		const { repository } = settings;
		const { every, landings: after } = settings.background ?? NO_BACKGROUND;
		const [last] = await newest(tx, repository, 1);
		if (last !== undefined && isOpen(last)) return "";
		if (every > 0 && (last === undefined || (epochNow() >= last.queuedAt + every * HOUR && tip !== last.commit)))
			return "clock";
		if (after > 0 && (await landedSince(tx, repository, last?.queuedAt ?? 0, after)) >= after) return "landings";
		return "";
	};

	const runs: JobHandle<{ repository: RepositoryId; run: string }, unknown, undefined> = self.job(BackgroundJob, {
		run: async ({ repository, run }, ctx) => {
			const asked = await self.tx(async (tx) => {
				const row = await tx.get(background, { run });
				const settings = await tx.get(repositories, { repository });
				if (row?.state !== "running" || settings === undefined || settings.removed !== 0) return undefined;
				const kept = (await newest(tx, repository, BACKGROUND_KEPT)).map((each) => each.run);
				const { checks, quiet } = settings.background ?? NO_BACKGROUND;
				const { folder, root, target, setup } = settings;
				// A run cut off by a restart begins anew.
				tx.update(background, { run }, { steps: [], outputs: [], logs: [], startedAt: epochNow() });
				return { run, folder, root, target, setup, checks, quiet, kept, common: settings.common };
			}, ctx);
			if (asked === undefined) return {};
			const signal = ctx.abortSignal ?? new AbortController().signal;
			const folders = [asked.folder, asked.common, asked.root];
			const checked = await runBackground(
				asked,
				{
					progress: ({ commit, steps, outputs, logs }) =>
						self.tx(async (tx) => {
							if ((await tx.get(background, { run }))?.state !== "running") return;
							const shown = outputs.map(({ step, text }) => ({ step, text: withoutFolders(text, folders) }));
							tx.update(background, { run }, { commit, steps: [...steps], outputs: shown, logs: [...logs] });
						}, ctx),
					quiet: async (command, minutes) => {
						try {
							const ultimate = await ultimateOf(repository, ctx);
							if (ultimate === null) return;
							await self.tx(async (tx) => {
								tell(tx, {
									session: ultimate,
									id: `${BACKGROUND_NOTE}quiet:${run}:${command}`,
									text: `Note: the background check \`${command}\` has printed nothing for ${minutes} minutes. It goes on until its own limit; nobody waits for it. Look only if it shouldn't be that quiet.`,
								});
							}, ctx);
						} catch (error) {
							if (!signal.aborted)
								reportError("branches: telling @ultimate of a quiet background check", error, ctx);
						}
					},
				},
				signal,
			);
			await settle(repository, run, checked, folders, ctx);
			return {};
		},
		finish: async (outcome, tx) => {
			const { repository, run } = outcome.args;
			if (outcome.kind === "failed") {
				const row = await tx.get(background, { run });
				if (row?.state === "running")
					tx.update(
						background,
						{ run },
						{ state: "failed", reason: unfinished(outcome.error), endedAt: epochNow() },
					);
			}
			await startIfIdle(tx, repository);
		},
	});

	/** Keeps how `run` ended, and tells @ultimate where that changes what it should know. */
	const settle = async (
		repository: RepositoryId,
		run: string,
		checked: Checked,
		folders: readonly string[],
		ctx: Ctx<PiRoamPrincipal>,
	) => {
		const state = checked.ok ? "passed" : "failed";
		const reason = checked.ok ? "" : withoutFolders(checked.reason, folders);
		const before = await self.tx(async (tx) => {
			const settings = await tx.get(repositories, { repository });
			const ended = (await newest(tx, repository)).filter((row) => row.run !== run && !isOpen(row));
			return {
				settings,
				why: (await tx.get(background, { run }))?.why ?? "",
				last: ended[0],
				good: ended.find((row) => row.state === "passed"),
			};
		}, ctx);
		const { settings, why, last, good } = before;
		const turned = checked.ok ? last?.state === "failed" : last?.state !== "failed";
		// Who started a run by hand waits to hear how it ended, also where that changes nothing.
		const byHand = why !== "clock" && why !== "landings";
		const ultimate = (turned || byHand) && settings !== undefined ? await ultimateOf(repository, ctx) : null;
		const text =
			ultimate === null || settings === undefined
				? ""
				: checked.ok
					? `Note: the background checks${byHand ? ` asked for by hand (${why})` : ""} pass${turned ? " again" : ""} on ${settings.target} at ${checked.commit.slice(0, 7)}.\n${timesOf(checked)}`.trim()
					: await failedText(settings, checked, reason, good?.commit ?? "");
		await self.tx(async (tx) => {
			if ((await tx.get(background, { run }))?.state !== "running") return;
			const { commit, steps, logs } = checked;
			const outputs = checked.outputs.map(({ step, text }) => ({ step, text: withoutFolders(text, folders) }));
			tx.update(
				background,
				{ run },
				{ state, reason, commit, steps: [...steps], outputs, logs: [...logs], endedAt: epochNow() },
			);
			if (ultimate !== null && text !== "")
				tell(tx, {
					session: ultimate,
					id: `${checked.ok ? `${BACKGROUND_NOTE}passed` : "background"}:${run}`,
					text,
				});
		}, ctx);
	};

	// The loop: what is due is queued, what waits starts once the lander is idle. A landing's end starts nothing by itself.
	self.onLive(async (ctx) => {
		for (;;) {
			const set: RepositoryRow[] = await self.tx(async (tx) => {
				const found: RepositoryRow[] = [];
				for await (const row of tx.rows(repositories, query(Repositories)))
					if (row.removed === 0 && (row.background?.checks.length ?? 0) > 0) found.push(row);
				return found;
			}, ctx);
			for (const settings of set) {
				try {
					const tip = await commitOf(settings.folder, settings.target);
					await self.tx(async (tx) => {
						const why = await dueOf(tx, settings, tip);
						if (why !== "") await queue(tx, settings.repository, why);
						else await startIfIdle(tx, settings.repository);
					}, ctx);
				} catch (error) {
					if (ctx.abortSignal?.aborted) throw error;
					reportError(`branches: the background checks of ${settings.repository}`, error, ctx);
				}
			}
			await sleep(LOOK, ctx);
		}
	});

	/** Queues a run asked for by `why` (a name), started once the lander is idle. */
	const checkNow = (repository: RepositoryId, why: string, ctx: Ctx<PiRoamPrincipal>) =>
		self.tx(async (tx) => runOf(await queue(tx, repository, why)), ctx);

	/** The project whose own repository `repository` is, and its @ultimate's session; `null`: none. */
	const ultimateOf = async (repository: RepositoryId, ctx: Ctx<PiRoamPrincipal>): Promise<SessionId | null> => {
		for (const { project, ultimate } of await projectsHere(ctx)) {
			const row = await thingIn(project, RepositoryKind.name, ctx);
			if (row !== undefined && idOf(RepositoryKind, row) === repository) return ultimate;
		}
		return null;
	};

	return { checkNow };
}
export type Background = ReturnType<typeof serveBackground>;

/** Each check: how it ended and how long it took with its whole log, or that it didn't run. */
const timesOf = ({ steps, logs }: Checked) =>
	steps
		.flatMap(({ kind, command, state, took }, at) => {
			if (kind !== "check") return [];
			if (state !== "passed" && state !== "failed") return [`- \`${command}\` didn't run`];
			const log = logs.find((file) => file.endsWith(`-${at}.log`));
			return [`- \`${command}\` ${state} in ${duration(took)}${log === undefined ? "" : `, log ${log}`}`];
		})
		.join("\n");

/** What wakes @ultimate when the background checks begin to fail: what failed, what landed since they last passed, and the output. */
async function failedText(settings: RepositoryRow, checked: Checked, reason: string, good: string): Promise<string> {
	const { folder, common, root, target } = settings;
	const folders = [folder, common, root];
	const sha = checked.commit.slice(0, 7);
	const range = good === "" ? ["-n", String(NAMED), checked.commit] : [`${good}..${checked.commit}`];
	const landed = (await answer(folder, ["log", "--first-parent", "--format=%h %s", `-n${NAMED}`, ...range])) ?? "";
	const since =
		good === ""
			? `No earlier run passed. The last landings:\n${landed}`
			: landed === ""
				? `Nothing landed since they last passed at ${good.slice(0, 7)}: the checks or the machine changed.`
				: `Landed since they last passed at ${good.slice(0, 7)}:\n${landed}`;
	const failed = checked.steps.flatMap(({ state }, at) => (state === "failed" ? [at] : []));
	const outputs = await Promise.all(failed.map((at) => endOf(checked, at, Math.floor(TOLD / failed.length))));
	return [
		`${BACKGROUND_FAILED}${target} at ${sha}: ${reason}. Landings don't wait for these checks, so one that landed may have broken it; a shaky check or the machine may too.`,
		timesOf(checked),
		since,
		...outputs.map((output) => withoutFolders(output, folders).trim()),
		"Find what broke it and start a branch to fix it; tell the people here if it needs them. You hear once they pass again.",
	]
		.filter((part) => part !== "")
		.join("\n\n");
}

/** The end of step `at`'s output, at most `most` characters, with where its whole log is; the run's own where the log is gone. */
async function endOf({ steps, logs, outputs }: Checked, at: number, most: number): Promise<string> {
	const head = steps[at]?.kind === "check" ? `\`${steps[at]?.command}\`: ` : "";
	const kept = outputs.find(({ step }) => step === at)?.text ?? "";
	const log = logs.find((file) => file.endsWith(`-${at}.log`));
	if (log === undefined) return `${head}\n${kept.slice(-most)}`;
	try {
		const text = await readFile(log, "utf8");
		const lines = text.split("\n").length;
		return `${head}the whole output is in ${log} (${lines} lines)${text.length > most ? "; its end:" : ":"}\n${text.slice(-most)}`;
		// biome-ignore lint/plugin/silent-catch: a log that is gone leaves the end the run kept, which follows.
	} catch {
		return `${head}\n${kept.slice(-most)}`;
	}
}
