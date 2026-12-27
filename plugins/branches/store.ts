// The plugin's store: serves `BranchesStore` (`stored.ts`) and runs the jobs that work on what it holds.
import { mkdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import {
	and,
	type Context,
	type Ctx,
	epochNow,
	eq,
	type FacetHost,
	type JobHandle,
	obj,
	type PiRoamPrincipal,
	query,
	type RequestId,
	reportError,
	SessionId,
	sleep,
	str,
	type Tx,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { processLock, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import { isClosed } from "../shared/closed.ts";
import { refOf } from "../shared/git.ts";
import { type Asked, awaitApproval, digestOf, NOBODY, NOT_ASKED, type Waiting } from "./approval.ts";
import { type Bell, newBell } from "./asking.ts";
import { ACTS, cleanUp, type Finished } from "./cleanup.ts";
import { WakesLater } from "./contract.server.ts";
import {
	type BranchHue,
	BranchId,
	type Outcome,
	READABLE_MS,
	RepositoryId,
	type SettingName,
	SubmissionId,
} from "./contract.ts";
import { Clone, newPatience, type Where } from "./elsewhere.ts";
import { hueFor, labelFor } from "./labels.ts";
import { type Landed, type Landing, landAll } from "./landing.ts";
import { logEnd, loggedIn, loggedOf, newLog, outputsOf } from "./log.ts";
import {
	againText,
	asideId,
	concludedText,
	keptText,
	landedText,
	newsKindOf,
	noteText,
	notLandedText,
	notStartedText,
	stoppedText,
	WAITED,
	waitedText,
} from "./news.ts";
import { refused } from "./own.ts";
import { plainKept, plainProblem, plainPush, withoutFolders } from "./plain.ts";
import { branchesPlugin } from "./plugin.ts";
import { forReaders } from "./readers.ts";
import { deliver, Report } from "./reports.ts";
import {
	AWAY_KEPT,
	branchOf,
	changesIn,
	cleaning,
	huesIn,
	inState,
	isAtWork,
	isCleaning,
	isWaiting,
	ofBranch,
	ofCall,
	ofRepository,
	ofSession,
	openIn,
	queueItemOf,
	settingsOf,
	storedOf,
	submittedOf,
} from "./rows.ts";
import { type Starting, startBranch } from "./starting.ts";
import { type AskedStop, type AtWork, askAboutStop, type Stop, watchStops } from "./stops.ts";
import { BranchesStore } from "./stored.ts";
import {
	Branches,
	type BranchRow,
	Changes,
	Chats,
	Hues,
	Landings,
	NO_SESSION,
	Notes,
	Outputs,
	Repositories,
	type SubmissionRow,
	Submissions,
} from "./tables.ts";
import { newWaits } from "./waits.ts";

const RERUN = { resume: "rerun" } as const;
const StartJob = branchesPlugin.job("start", {
	version: 1,
	args: obj({ branch: BranchId }),
	result: obj({}),
	persist: RERUN,
});
const LandJob = branchesPlugin.job("land", {
	version: 1,
	args: obj({ repository: RepositoryId }),
	result: obj({}),
	persist: RERUN,
});
const CleanJob = branchesPlugin.job("clean", {
	version: 1,
	args: obj({ branch: BranchId }),
	result: obj({}),
	persist: RERUN,
});
/** Archives a cleaned-up branch's session once it was readable for `READABLE_MS`. */
const ArchiveJob = branchesPlugin.job("archive", {
	version: 1,
	args: obj({ branch: BranchId }),
	result: obj({}),
	persist: RERUN,
});
/** How often a branch whose session is to be archived is looked at again, in ms: it may have been looked at anew. */
const ARCHIVE_LOOK_MS = 60 * 60_000;
/** Asks the owners about a submission, and takes back requests that no longer count. */
const ApproveJob = branchesPlugin.job("approve", {
	version: 1,
	args: obj({ submission: SubmissionId, session: SessionId }),
	result: obj({}),
	persist: RERUN,
});
const ReportJob = branchesPlugin.job("tell", { version: 1, args: Report, result: obj({}), persist: RERUN });
/**
 * Reports before 0.5.0, which named no conversation: one still on its way has to arrive. A job of its own, as a stored run of
 * an older version stays blocked at a server's start, whatever the job `accepts`.
 */
export const OldReportJob = branchesPlugin.job("report", {
	version: 1,
	args: obj({ session: SessionId, id: str(), text: str() }),
	result: obj({}),
	persist: RERUN,
});
/** Asks the owners about a branch whose session stopped, and takes back requests that no longer count. */
const StoppedJob = branchesPlugin.job("stopped", {
	version: 1,
	args: obj({ branch: BranchId, session: SessionId }),
	result: obj({}),
	persist: RERUN,
});

/** Serves `BranchesStore` on `host`, and `WakesLater`, which it reads. */
export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(WakesLater, { compose: (table) => [...table].map(({ value }) => value) });
	host.serve(BranchesStore, (_params, self) => {
		const repositories = self.table(Repositories);
		const branches = self.table(Branches);
		const changes = self.table(Changes);
		const submissions = self.table(Submissions);
		const chats = self.table(Chats);
		const notes = self.table(Notes);
		const hues = self.table(Hues);
		const landings = self.table(Landings);
		const outputs = self.table(Outputs);
		const logged = { repositories, submissions, landings, outputs };
		const { leadsTo, hearsOf, becameOf } = newWaits({ branches, submissions });
		const log = newLog(logged, (write, ctx) => self.tx(write, ctx));
		const runtime = self.registry(ServerRuntime);
		const wakes = self.registry(WakesLater);

		/** The questions to owners under way, told when a write here may concern them. */
		const bells = new Map<SubmissionId | BranchId, Bell>();
		/** Runs `write`, then has them look again. */
		const ringing = async <T>(write: Promise<T>): Promise<T> => {
			const written = await write;
			for (const bell of bells.values()) bell.ring();
			return written;
		};

		const reporting = {
			run: async (report: Report, ctx: Ctx<PiRoamPrincipal>) => {
				await sendTarget(report, ctx);
				await deliver(await forReaders(report, ctx), ctx);
				return {};
			},
			// Cut off by crashes, which say nothing about the report: it still has to arrive.
			finish: (outcome: { readonly kind: string; readonly args: Report }, tx: Tx) => {
				if (outcome.kind === "failed") tell(tx, outcome.args);
			},
		};
		const reports: JobHandle<Report, unknown, undefined> = self.job(ReportJob, reporting);
		self.job(OldReportJob, reporting);
		const tell = (tx: Tx, report: Report) => void tx.start(reports, report, { key: report.id });
		/** Where the clone of `row`'s branch is, if it works on another machine. */
		const whereOf = async (tx: Tx, row: BranchRow): Promise<Where | undefined> => {
			const repository = row.machine === "" ? undefined : await tx.get(repositories, { repository: row.repository });
			if (repository === undefined) return undefined;
			const { project, machine, worktree, gitBranch, base } = row;
			const { taken = [], prepared } = row;
			const whole = prepared === 1;
			return { project, machine, worktree, folder: repository.folder, gitBranch, base, taken, whole };
		};
		const cloneOf = async (tx: Tx, row: BranchRow, ctx: Ctx<PiRoamPrincipal>) => {
			const where = await whereOf(tx, row);
			return where && new Clone(runtime.value.host, where, ctx);
		};
		/** Before a branch elsewhere hears that it did not land, it gets the target as it is now: it may have to merge it. */
		const sendTarget = async ({ id }: Report, ctx: Ctx<PiRoamPrincipal>) => {
			const [kind, submission] = id.split(":");
			if (kind !== "not-landed") return;
			const patience = newPatience();
			for (;;)
				try {
					return await self
						.tx(async (tx) => {
							const row = await tx.get(submissions, { submission: submission as SubmissionId });
							const of = row && (await tx.get(branches, { branch: row.branch }));
							const clone = of && (await cloneOf(tx, of, ctx));
							return clone && (() => clone.sendTarget(row.target));
						}, ctx)
						.then((send) => send?.());
				} catch (error) {
					if (ctx.abortSignal?.aborted) throw error;
					if (await patience(error, ctx)) continue;
					return reportError(`branches: sending the target for ${id}`, error, ctx);
				}
		};
		/**
		 * Tells whoever started a branch, in the thread it was started in if it was one. The main chat then gets the same as a
		 * note, but for what the thread has to settle: @ultimate's `<now>` says that.
		 */
		const tellStarter = (
			tx: Tx,
			{ startedBy: session, conversation }: Pick<BranchRow, "startedBy" | "conversation">,
			report: Pick<Report, "id" | "text">,
		) => {
			tell(tx, {
				session,
				...(conversation && { conversation: conversation as ConversationKey }),
				...report,
			});
			if (conversation !== "" && !["stopped", "kept"].includes(newsKindOf(report)))
				tell(tx, { session, id: asideId(report.id), text: report.text });
		};

		/** In `tx`: gives branch `row`, which has none yet, a colour; answers its label: `asked`, unless another open one has that. */
		const labelled = async (tx: Tx, row: Pick<BranchRow, "branch" | "repository" | "title">, asked: string) => {
			const open = new Map<BranchId, string>();
			for await (const { branch, topic, state } of tx.rows(branches, ofRepository(row.repository)))
				if (branch !== row.branch && state !== "landed" && state !== "closed") open.set(branch, topic);
			const taken: { readonly hue: BranchHue; readonly label: string }[] = [];
			let last: { readonly hue: BranchHue; readonly given: number } | undefined;
			for await (const each of tx.rows(hues, huesIn(row.repository))) {
				const label = open.get(each.branch);
				if (label !== undefined) taken.push({ hue: each.hue, label });
				last = each;
			}
			const { branch, repository, title } = row;
			const hue = hueFor(
				taken.map((each) => each.hue),
				last?.hue,
			);
			tx.put(hues, { branch, repository, hue, given: (last?.given ?? 0) + 1 });
			return labelFor(
				asked,
				title,
				taken.map(({ label }) => label),
			);
		};

		/** In `tx`: `branch` could not start, which its starter hears. */
		const startFailed = async (tx: Tx, branch: BranchId, problem: string) => {
			const row = await tx.get(branches, { branch });
			if (row?.state !== "starting") return;
			tx.update(branches, { branch }, { state: "failed", problem, waitsFor: "", changedAt: epochNow() });
			// What a start given up half way left behind.
			if (row.session === NO_SESSION) clean(tx, row);
			tellStarter(tx, row, {
				id: `start-failed:${branch}`,
				text: notStartedText(row.title, plainProblem(problem)),
			});
		};
		const updateBranch = (
			branch: BranchId,
			set: Partial<Pick<BranchRow, "prepared" | "making" | "session" | "problem">>,
			ctx: Context,
		) => self.tx(async (tx) => tx.update(branches, { branch }, { ...set, changedAt: epochNow() }), ctx);

		const starts = self.job(StartJob, {
			run: async ({ branch }, ctx) => {
				await startBranch(
					branch,
					{
						get: (at) => self.tx((tx) => startingOf(tx, branch, ctx), at),
						prepared: (at) => updateBranch(branch, { prepared: 1 }, at),
						making: (at) => updateBranch(branch, { making: 1 }, at),
						made: (session, at) => updateBranch(branch, { session }, at),
						working: (at) =>
							self.tx(async (tx) => {
								const row = await tx.get(branches, { branch });
								if (row?.state === "starting")
									tx.update(branches, { branch }, { state: "working", problem: "", changedAt: epochNow() });
							}, at),
						away: (problem, at) => updateBranch(branch, { problem }, at),
						failed: (problem, at) => self.tx((tx) => startFailed(tx, branch, problem), at),
					},
					runtime.value,
					ctx,
				);
				return {};
			},
			finish: async (outcome, tx) => {
				if (outcome.kind === "failed") await startFailed(tx, outcome.args.branch, unfinished(outcome.error));
			},
		});
		const startingOf = async (tx: Tx, branch: BranchId, ctx: Ctx<PiRoamPrincipal>): Promise<Starting | undefined> => {
			const row = await tx.get(branches, { branch });
			if (row?.state !== "starting") return undefined;
			const repository = await tx.get(repositories, { repository: row.repository });
			if (repository === undefined) return undefined;
			return {
				...row,
				folder: repository.folder,
				setup: repository.setup,
				target: repository.target,
				clone: await cloneOf(tx, row, ctx),
				prepared: row.prepared === 1,
				making: row.making === 1,
				session: row.session === NO_SESSION ? null : row.session,
			};
		};

		const cleans: JobHandle<{ branch: BranchId }, unknown, undefined> = self.job(CleanJob, {
			run: async ({ branch }, ctx) => {
				// Its start may still be under way, and so may a run of this job that a reload cut off.
				const lock = await processLock(`${branchesPlugin.name}:start:${branch}`, ctx);
				try {
					let asked = 0;
					const current = async (tx: Tx) => {
						const row = await tx.get(branches, { branch });
						return row !== undefined && row.asked === asked && isCleaning(row) ? row : undefined;
					};
					const rows = {
						get: (at: Context) =>
							self.tx(async (tx) => {
								const row = await tx.get(branches, { branch });
								if (row === undefined || !isCleaning(row)) return undefined;
								asked = row.asked;
								return finishedOf(tx, row, ctx);
							}, at),
						removing: (tip: string, at: Context) =>
							self.tx(async (tx) => {
								if ((await current(tx)) !== undefined)
									tx.update(branches, { branch }, { cleanup: "removing", tip, changedAt: epochNow() });
							}, at),
						kept: (reason: string, work: string, at: Context) =>
							self.tx(async (tx) => {
								const row = await current(tx);
								if (row !== undefined) keep(tx, row, reason, work);
							}, at),
						away: (again: boolean, at: Context) =>
							self.tx(async (tx) => {
								const row = await tx.get(branches, { branch });
								if (row?.cleanup === "waiting" && !again) keep(tx, row, AWAY_KEPT, "");
								// Once its removal was begun it stays so: what was put aside there was looked at.
								if (row?.cleanup === "removing" && !again) tx.update(branches, { branch }, { kept: AWAY_KEPT });
								if (row?.cleanup === "kept" && row.kept === AWAY_KEPT && again)
									tx.update(branches, { branch }, { cleanup: "waiting" });
							}, at),
						done: (at: Context) =>
							self.tx(async (tx) => {
								const row = await tx.get(branches, { branch });
								if (row === undefined) return;
								const changedAt = epochNow();
								// Its session stays readable a while, and its archive holds up a retired repository's end.
								const archiveAt = row.session === NO_SESSION ? 0 : changedAt + READABLE_MS;
								const gone = {
									cleanup: "done",
									kept: "",
									work: "",
									discard: "",
									changedAt,
									archiveAt,
								} as const;
								tx.update(branches, { branch }, gone);
								if (archiveAt === 0) await dropRetired(tx, row.repository);
								else tx.start(archives, { branch }, { key: branch });
							}, at),
					};
					await cleanUp(rows, ACTS, ctx);
				} finally {
					await lock.release();
				}
				return {};
			},
			finish: async (outcome, tx) => {
				const { branch } = outcome.args;
				const row = await tx.get(branches, { branch });
				if (row === undefined || !isCleaning(row)) return;
				if (outcome.kind === "failed")
					keep(tx, row, `it could not be cleaned up: ${unfinished(outcome.error)}`, "");
				// Asked for again after the run last looked.
				else tx.start(cleans, { branch }, { key: branch });
			},
		});
		const archives: JobHandle<{ branch: BranchId }, unknown, undefined> = self.job(ArchiveJob, {
			run: async ({ branch }, ctx) => {
				for (;;) {
					const row = await self.tx((tx) => tx.get(branches, { branch }), ctx);
					if (row === undefined || row.cleanup !== "done" || row.archiveAt === 0) return {};
					const left = row.archiveAt - epochNow();
					if (left > 0) {
						await sleep(Math.min(left, ARCHIVE_LOOK_MS), ctx);
						continue;
					}
					// One archived meanwhile, by a person, stays as they left it, also once they restore it.
					await ACTS.idle(row, ctx);
					await ACTS.archive(row, ctx);
					await self.tx(async (tx) => {
						const now = await tx.get(branches, { branch });
						if (now?.cleanup !== "done" || now.archiveAt !== row.archiveAt) return;
						tx.update(branches, { branch }, { archiveAt: 0 });
						await dropRetired(tx, now.repository);
					}, ctx);
				}
			},
			finish: (outcome) => {
				// Tried again at the next start.
				if (outcome.kind === "failed")
					reportError(`branches: archiving branch ${outcome.args.branch}`, outcome.error);
			},
		});
		/** In `tx`: has finished branch `row` cleaned up. */
		const clean = (tx: Tx, { branch, asked }: BranchRow) => {
			tx.update(branches, { branch }, { cleanup: "waiting", asked: asked + 1, changedAt: epochNow() });
			tx.start(cleans, { branch }, { key: branch });
		};
		/** In `tx`: branch `row` is kept, which its starter hears once per reason. */
		const keep = (tx: Tx, row: BranchRow, reason: string, work: string) => {
			const { branch, title, session, asked } = row;
			tx.update(branches, { branch }, { cleanup: "kept", kept: reason, work, changedAt: epochNow() });
			// What a person discarded stays so while its machine is only out of reach.
			const away = reason === AWAY_KEPT;
			if (!away) tx.update(branches, { branch }, { discard: "" });
			if (reason !== row.kept)
				tellStarter(tx, row, {
					id: `kept:${branch}:${asked}${away ? ":away" : ""}`,
					text: keptText({ title, session, reason: plainKept(reason), unlanded: work !== "" }),
				});
		};
		const finishedOf = async (tx: Tx, row: BranchRow, ctx: Ctx<PiRoamPrincipal>): Promise<Finished | undefined> => {
			const repository = await tx.get(repositories, { repository: row.repository });
			if (repository === undefined) return undefined;
			// What landed is looked for where it landed, also once the owner chose another target.
			const landed =
				row.last?.outcome === "landed" ? await tx.get(submissions, { submission: row.last.submission }) : undefined;
			const { branch, project, gitBranch, worktree, tip, discard } = row;
			return {
				branch,
				folder: repository.folder,
				target: landed?.target ?? repository.target,
				aim: repository.target,
				project,
				gitBranch,
				worktree,
				clone: await cloneOf(tx, row, ctx),
				tip,
				discard,
				session: row.session === NO_SESSION ? null : row.session,
				removing: row.cleanup === "removing",
			};
		};
		/** In `tx`: drops what was kept of the chat of `session`, which is gone. */
		const dropWords = (tx: Tx, session: SessionId) => {
			tx.delete(chats, { session });
			tx.delete(notes, { session });
		};
		/** In `tx`: drops a retired repository once all its branches are cleaned up. */
		const dropRetired = async (tx: Tx, repository: RepositoryId) => {
			if ((await tx.get(repositories, { repository }))?.removed !== 2) return;
			const sessions: SessionId[] = [];
			for await (const { cleanup, session, archiveAt } of tx.rows(branches, ofRepository(repository))) {
				if (cleanup !== "done" || archiveAt !== 0) return;
				sessions.push(session);
			}
			for (const session of sessions) dropWords(tx, session);
			tx.deleteWhere(submissions, (row) => eq(row.repository, repository));
			tx.deleteWhere(landings, (row) => eq(row.repository, repository));
			tx.deleteWhere(outputs, (row) => eq(row.repository, repository));
			tx.deleteWhere(hues, (row) => eq(row.repository, repository));
			tx.deleteWhere(changes, (row) => eq(row.repository, repository));
			tx.deleteWhere(branches, (row) => eq(row.repository, repository));
			tx.delete(repositories, { repository });
		};
		// The sweep at start: what finished and is still there, whatever kept it, is looked at again.
		self.onLive((ctx) =>
			self.tx(async (tx) => {
				const found: BranchRow[] = [];
				for (const state of ["waiting", "removing", "kept"] as const)
					for await (const row of tx.rows(branches, cleaning(state))) found.push(row);
				for (const row of found) {
					if (row.cleanup === "kept") clean(tx, row);
					else tx.start(cleans, { branch: row.branch }, { key: row.branch });
				}
				for await (const { branch, archiveAt } of tx.rows(branches, cleaning("done")))
					if (archiveAt !== 0) tx.start(archives, { branch }, { key: branch });
			}, ctx),
		);

		// Those open since before branches had labels of their own and colours, the oldest first.
		self.onLive(async (ctx) => {
			const found = await self.tx(async (tx) => {
				const without: BranchRow[] = [];
				// By state: what finished, most of them, isn't read.
				for (const state of ["starting", "working", "submitted", "landing", "failed"] as const)
					for await (const row of tx.rows(branches, inState(state)))
						if (!(await tx.get(hues, { branch: row.branch }))) without.push(row);
				return without.sort((a, b) => a.startedAt - b.startedAt);
			}, ctx);
			// One at a time: a transaction's queries don't find what it wrote.
			for (const { branch } of found)
				await self.tx(async (tx) => {
					const row = await tx.get(branches, { branch });
					if (row !== undefined) tx.update(branches, { branch }, { topic: await labelled(tx, row, row.topic) });
				}, ctx);
		});

		// A session deleted before version 3 recorded that: without it nobody would see what is kept of the branch.
		self.onLive(async (ctx) => {
			const kept = await self.tx(async (tx) => {
				const found: BranchRow[] = [];
				// The sweep above may have taken it up already.
				for (const state of ["waiting", "removing", "kept"] as const)
					for await (const row of tx.rows(branches, cleaning(state)))
						if (row.gone === 0 && row.session !== NO_SESSION) found.push(row);
				return found;
			}, ctx);
			if (kept.length === 0) return;
			const things = await ctx.get(Things, {});
			const there = await things.archivedOf({ workspaces: kept.map(({ session }) => session) }, ctx);
			const known = new Set(there.map(({ workspace }) => workspace));
			const gone = kept.filter(({ session }) => !known.has(session));
			await self.tx(async (tx) => {
				for (const { branch } of gone) tx.update(branches, { branch }, { gone: 1 });
			}, ctx);
		});

		// A session deleted while this plugin was off: nobody told it to drop what it kept of the chat.
		self.onLive(async (ctx) => {
			const kept = await self.tx(async (tx) => {
				const found = new Set<SessionId>();
				for await (const { session } of tx.rows(chats, query(Chats))) found.add(session);
				for await (const { session } of tx.rows(notes, query(Notes))) found.add(session);
				return [...found];
			}, ctx);
			if (kept.length === 0) return;
			const there = await (await ctx.get(Things, {})).archivedOf({ workspaces: kept }, ctx);
			const known = new Set(there.map(({ workspace }) => workspace));
			const gone = kept.filter((session) => !known.has(session));
			await self.tx(async (tx) => {
				for (const session of gone) dropWords(tx, session);
			}, ctx);
		});

		/** In `tx`: branch `branch` while its session is to do the next step. */
		const atWork = async (tx: Tx, branch: BranchId) => {
			const row = await tx.get(branches, { branch });
			return row !== undefined && isAtWork(row) ? row : undefined;
		};
		/** In `tx`: the starter of `row`'s branch hears of the stop, once, also when a summary of the conversation came after it. */
		const tellStopped = (tx: Tx, row: BranchRow, { active, answered }: Stop, reason: string) =>
			tellStarter(tx, row, {
				id: `stopped:${row.branch}:${answered || active}`,
				text: stoppedText({ title: row.title, session: row.session, reason }),
			});
		/** In `tx`: `row` waits no more for `target`, of which `what` became; its session hears that. */
		const waited = (tx: Tx, row: BranchRow, target: BranchRow | undefined, what: string) => {
			const at = epochNow();
			tx.update(branches, { branch: row.branch }, { waitsFor: "", changedAt: at });
			// One without a session has no readers of its own to go by, so its title stays out.
			const text =
				target === undefined || target.session === NO_SESSION
					? `You waited for another branch: it ${what}.${WAITED}`
					: waitedText({ title: target.title, session: target.session, what });
			tell(tx, { session: row.session, id: `waited:${row.branch}:${at}`, text });
		};
		const askStop = (tx: Tx, { branch, session }: BranchRow) =>
			void tx.start(stops, { branch, session }, { key: branch });
		/** In `tx`: the stop of `branch` the owners are asked about. */
		const askedStop = async (tx: Tx, branch: BranchId): Promise<AskedStop | undefined> => {
			const row = await atWork(tx, branch);
			if (row?.stop?.inbox !== "open") return undefined;
			const { session, title, startedBy, askedBy, stop } = row;
			return { session, title, startedBy, askedBy, stop };
		};
		const stops: JobHandle<{ branch: BranchId; session: SessionId }, unknown, undefined> = self.job(StoppedJob, {
			run: async ({ branch, session }, ctx) => {
				/** Changes the stop begun at `active`, while owners are asked about it. */
				const change = (active: number, set: Partial<Stop>, at: Context, also?: (tx: Tx) => void) =>
					self.tx(async (tx) => {
						const stop = (await askedStop(tx, branch))?.stop;
						if (stop?.active !== active) return;
						tx.update(branches, { branch }, { stop: { ...stop, ...set } });
						also?.(tx);
					}, at);
				const bell = newBell();
				bells.set(branch, bell);
				try {
					await askAboutStop(
						{
							look: (at) => self.tx((tx) => askedStop(tx, branch), at),
							asked: (active, requests, at) => change(active, { requests: [...requests] }, at),
							settled: (active, by, at) =>
								change(active, { inbox: "no", requests: [] }, at, (tx) => {
									if (by !== undefined)
										tell(tx, { session, id: `again:${branch}:${active}`, text: againText({ by }) });
								}),
						},
						bell,
						session,
						runtime.value.host,
						ctx,
					);
				} catch (error) {
					// `finish` starts it again.
					if (!ctx.abortSignal?.aborted) await sleep(5_000, ctx);
					throw error;
				} finally {
					bells.delete(branch);
				}
				return {};
			},
			finish: async (outcome, tx) => {
				const { branch, session } = outcome.args;
				if (outcome.kind === "failed" || (await askedStop(tx, branch)) !== undefined)
					tx.start(stops, { branch, session }, { key: branch });
			},
		});
		self.onLive((ctx) =>
			watchStops(
				{
					wakes: () => wakes.value,
					atWork: (at) =>
						self.tx(async (tx) => {
							const found: AtWork[] = [];
							const rows: BranchRow[] = [];
							for (const state of ["working", "failed"] as const)
								for await (const row of tx.rows(branches, inState(state))) if (isAtWork(row)) rows.push(row);
							for (const row of rows) {
								const { branch, session, state, worktree, last, stop } = row;
								const refusedAt = state === "failed" ? (last?.at ?? 0) : 0;
								const heard = await hearsOf(tx, row);
								const { waitsFor } = row;
								const awaited =
									waitsFor === ""
										? null
										: ((await tx.get(branches, { branch: waitsFor }))?.session ?? NO_SESSION);
								found.push({
									branch,
									session,
									state: state as AtWork["state"],
									isolated: worktree !== "",
									...heard,
									waits: heard.waits || awaited !== null,
									awaited,
									refusedAt,
									stop,
								});
							}
							return found;
						}, at),
					endWaits: (archived, at) =>
						self.tx(async (tx) => {
							const rows: BranchRow[] = [];
							for (const state of ["working", "failed"] as const)
								for await (const row of tx.rows(branches, inState(state)))
									if (isAtWork(row) && row.waitsFor !== "") rows.push(row);
							for (const row of rows) {
								const target = await tx.get(branches, { branch: row.waitsFor as BranchId });
								const what = await becameOf(tx, target, target !== undefined && archived.has(target.session));
								if (what !== undefined) waited(tx, row, target, what);
							}
						}, at),
					stopped: (branch, stop, at) =>
						ringing(
							self.tx(async (tx) => {
								const row = await atWork(tx, branch);
								// Said to wait since it was looked at.
								if (row === undefined || (row.waitsFor !== "" && stop.kind !== "failed")) return;
								tx.update(branches, { branch }, { stop });
								if (stop.starter === "told") tellStopped(tx, row, stop, stop.reason);
								if (stop.inbox === "open") askStop(tx, row);
							}, at),
						),
					went: (branch, at) =>
						ringing(
							self.tx(async (tx) => {
								if ((await atWork(tx, branch)) !== undefined) tx.update(branches, { branch }, { stop: null });
							}, at),
						),
					tell: (branch, at) =>
						self.tx(async (tx) => {
							const row = await atWork(tx, branch);
							if (row?.stop?.starter !== "later") return;
							tx.update(branches, { branch }, { stop: { ...row.stop, starter: "told", at: epochNow() } });
							tellStopped(tx, row, row.stop, `${row.stop.reason}; its last answer was to a person there`);
						}, at),
					ask: (branch, at) =>
						self.tx(async (tx) => {
							const row = await atWork(tx, branch);
							if (row?.stop?.inbox !== "later") return;
							tx.update(branches, { branch }, { stop: { ...row.stop, inbox: "open" } });
							askStop(tx, row);
						}, at),
				},
				runtime.value.host,
				ctx,
			),
		);

		/** The next one for the lander: those that wait for an owner hold up nobody. */
		const firstOpen = async (tx: Tx, repository: RepositoryId) => {
			for await (const row of tx.rows(submissions, openIn(repository))) if (row.gate === "") return row;
			return undefined;
		};

		/** In `tx`: what an owner has to agree to for `row` to land as things stand; `undefined` once it can't. */
		const askedOf = async (tx: Tx, row: SubmissionRow): Promise<Asked | undefined> => {
			const settings = await tx.get(repositories, { repository: row.repository });
			if (settings?.removed !== 0) return undefined;
			const { target, checks, setup, push, after } = settings;
			return { commit: row.commit, target, checks, setup, push, after };
		};
		const approvals: JobHandle<{ submission: SubmissionId; session: SessionId }, unknown, undefined> = self.job(
			ApproveJob,
			{
				run: async ({ submission, session }, ctx) => {
					const whileWaiting = (change: (tx: Tx, row: SubmissionRow) => Promise<void> | void, at: Context) =>
						self.tx(async (tx) => {
							const row = await tx.get(submissions, { submission });
							if (row !== undefined && isWaiting(row)) await change(tx, row);
						}, at);
					const bell = newBell();
					bells.set(submission, bell);
					try {
						await awaitApproval(
							{
								look: (at) => self.tx((tx) => waitingOf(tx, submission), at),
								open: (at) =>
									self.tx(async (tx) => {
										const [branch] = (await tx.page(branches, ofSession(session), 1)).items;
										if (branch === undefined) return [];
										const found: RequestId[] = [];
										for await (const row of tx.rows(submissions, ofBranch(branch.branch)))
											if (isWaiting(row) && row.approval)
												found.push(...row.approval.requests.map(({ request }) => request));
										return found;
									}, at),
								asked: (approval, target, at) =>
									whileWaiting((tx) => tx.update(submissions, { submission }, { approval, target }), at),
								approved: (by, digest, at) =>
									whileWaiting(async (tx, row) => {
										const asked = await askedOf(tx, row);
										if (row.approval?.digest !== digest || asked === undefined || digestOf(asked) !== digest)
											return;
										tx.update(
											submissions,
											{ submission },
											{ gate: "", approval: { digest, requests: [], by } },
										);
										land(tx, row.repository);
									}, at),
								unsaid: (by, at) =>
									self.tx(async (tx) => {
										const approval = (await tx.get(submissions, { submission }))?.approval;
										if (approval?.by === by)
											tx.update(submissions, { submission }, { approval: { ...approval, by: NOBODY } });
									}, at),
								failed: (reason, output, at) =>
									whileWaiting((tx, row) => settle(tx, row, { kind: "failed", reason, output }), at),
							},
							bell,
							session,
							runtime.value.host,
							ctx,
						);
					} catch (error) {
						// `finish` starts it again.
						if (!ctx.abortSignal?.aborted) await sleep(5_000, ctx);
						throw error;
					} finally {
						bells.delete(submission);
					}
					return {};
				},
				// Left to do whatever ended the run: a person may take longer than the server lives.
				finish: async (outcome, tx) => {
					const { submission, session } = outcome.args;
					if (outcome.kind === "failed" || (await waitingOf(tx, submission)) !== undefined)
						ask(tx, submission, session);
				},
			},
		);
		const ask = (tx: Tx, submission: SubmissionId, session: SessionId) =>
			void tx.start(approvals, { submission, session }, { key: submission });
		const waitingOf = async (tx: Tx, submission: SubmissionId): Promise<Waiting | undefined> => {
			const row = await tx.get(submissions, { submission });
			if (row === undefined || !isWaiting(row)) return undefined;
			const branch = await tx.get(branches, { branch: row.branch });
			const settings = await tx.get(repositories, { repository: row.repository });
			const asked = await askedOf(tx, row);
			if (branch === undefined || settings === undefined || asked === undefined) return undefined;
			const { approval = NOT_ASKED, conversation, toolCall, divergence } = row;
			const { session, title, startedBy, askedBy, machineName: machine } = branch;
			return {
				...asked,
				session,
				// One submitted before version 3 has its card in the main conversation, under no call.
				conversation: conversation || ROOT_MAIN,
				toolCall: toolCall || branchesPlugin.name,
				title,
				startedBy,
				askedBy,
				divergence,
				machine,
				folder: settings.folder,
				approval,
			};
		};
		/** In `tx`: `row` is over as `landed` says, or withdrawn; what an owner was asked about it is taken back. */
		const drop = async (tx: Tx, row: SubmissionRow, landed?: Landed) => {
			const { submission, branch, approval } = row;
			await logEnd(logged, tx, row, landed);
			tx.update(submissions, { submission }, { open: 0, gate: "", ...(approval && { approval: NOT_ASKED }) });
			const of = await tx.get(branches, { branch });
			if (approval !== undefined && of !== undefined) ask(tx, submission, of.session);
		};
		/** In `tx`: submission `row` ended as `landed` says; whoever has to act next hears it. */
		const settle = async (tx: Tx, row: SubmissionRow, landed: Landed) => {
			const { submission, branch, target } = row;
			const of = await tx.get(branches, { branch });
			const settings = await tx.get(repositories, { repository: row.repository });
			const folders =
				settings === undefined ? [] : [settings.folder, settings.common, settings.root, settings.worktrees];
			const output = landed.kind === "landed" ? "" : lastLines(withoutFolders(landed.output, folders));
			tx.update(submissions, { submission }, { landing: 0, step: "", output });
			await drop(tx, row, landed);
			if (of === undefined) return;
			const at = epochNow();
			const last: Outcome =
				landed.kind === "landed"
					? { submission, outcome: "landed", reason: "", landed: landed.commit, at, push: landed.push }
					: {
							submission,
							outcome: "failed",
							reason: landed.reason,
							landed: "",
							at,
							push: { state: "none", reason: "" },
						};
			const state = landed.kind === "landed" ? "landed" : of.state === "closed" ? "closed" : "failed";
			tx.update(branches, { branch }, { state, last, changedAt: at });
			if (state !== "failed") clean(tx, of);
			if (landed.kind === "landed") {
				tellStarter(tx, of, {
					id: `landed:${submission}`,
					text: landedText({
						title: of.title,
						session: of.session,
						target,
						sha: landed.commit,
						divergence: row.divergence,
						unpushed: landed.push.reason && plainPush(landed.push.reason),
					}),
				});
				// Its starter set it, or its @ultimate: a message that wakes, as somebody has to look.
				if (landed.after)
					tellStarter(tx, of, {
						id: `after-failed:${submission}`,
						text: `The branch "${of.title}" landed on ${target}, but the command after landing failed: ${withoutFolders(landed.after, folders)}`,
					});
			} else
				tell(tx, {
					session: of.session,
					id: `not-landed:${submission}`,
					text: notLandedText({ target, reason: withoutFolders(landed.reason, folders), output: landed.output }),
				});
		};
		const lands: JobHandle<{ repository: RepositoryId }, unknown, undefined> = self.job(LandJob, {
			run: async ({ repository }, ctx) => {
				await landAll(
					{
						next: (at) => self.tx((tx) => nextLanding(tx, repository), at),
						step: (submission, step, merged, at) =>
							self.tx(async (tx) => {
								if ((await tx.get(submissions, { submission }))?.open !== 1) return false;
								tx.update(submissions, { submission }, { step, merged });
								return true;
							}, at),
						moved: (submission, step, merged, at) =>
							self.tx(async (tx) => {
								if ((await tx.get(submissions, { submission }))?.open !== 1) return false;
								tx.update(submissions, { submission }, { step, merged, landed: 1 });
								return true;
							}, at),
						standing: (submission, at) =>
							self.tx(async (tx) => {
								const row = await tx.get(submissions, { submission });
								const asked = row?.open === 1 ? await askedOf(tx, row) : undefined;
								if (row === undefined || asked === undefined) return undefined;
								return { approval: row.approval, digest: digestOf(asked) };
							}, at),
						log,
						closed: (landing, at) => isClosed(landing, runtime.value.host, at),
						hold: (submission, at) =>
							self.tx(async (tx) => {
								const row = await tx.get(submissions, { submission });
								if (row?.open !== 1) return;
								const { branch } = row;
								const gate = { gate: "waiting", landing: 0, step: "", merged: "" } as const;
								tx.update(submissions, { submission }, { ...gate, approval: NOT_ASKED });
								const of = await tx.get(branches, { branch });
								const back =
									of?.state === "landing" ? ({ state: "submitted", changedAt: epochNow() } as const) : {};
								if (of === undefined) return;
								tx.update(branches, { branch }, { guarded: 1, ...back });
								ask(tx, submission, of.session);
							}, at),
						settle: (submission, landed, at) =>
							self.tx(async (tx) => {
								const row = await tx.get(submissions, { submission });
								if (row?.open === 1) await settle(tx, row, landed);
							}, at),
					},
					ctx,
				);
				return {};
			},
			finish: async (outcome, tx) => {
				const { repository } = outcome.args;
				const first = await firstOpen(tx, repository);
				if (first === undefined) return;
				// The one it was landing goes, or the next run would end the same way.
				if (outcome.kind === "failed") {
					const reason = unfinished(outcome.error);
					await settle(
						tx,
						first,
						first.landed === 1
							? { kind: "landed", commit: first.merged, push: { state: "failed", reason } }
							: { kind: "failed", reason, output: "" },
					);
				}
				// Submitted after the run last looked.
				land(tx, repository);
			},
		});
		const land = (tx: Tx, repository: RepositoryId) => void tx.start(lands, { repository }, { key: repository });
		const nextLanding = async (tx: Tx, repository: RepositoryId): Promise<Landing | undefined> => {
			const row = await firstOpen(tx, repository);
			const settings = await tx.get(repositories, { repository });
			const branch = row === undefined ? undefined : await tx.get(branches, { branch: row.branch });
			if (row === undefined || settings?.removed !== 0 || branch === undefined) return undefined;
			tx.update(submissions, { submission: row.submission }, { landing: 1 });
			if (branch.state === "submitted")
				tx.update(branches, { branch: row.branch }, { state: "landing", changedAt: epochNow() });
			const { folder, common, root, checks, setup, push, after } = settings;
			const { title, session, project } = branch;
			return { ...row, folder, common, root, checks, setup, push, after, title, session, project };
		};

		/** In `tx`: closes branch `row`, drops what it had queued (`landing`: the one landing too) and cleans up. */
		const end = async (tx: Tx, row: BranchRow, landing: boolean) => {
			const { branch } = row;
			const queued: SubmissionRow[] = [];
			for await (const item of tx.rows(submissions, ofBranch(branch))) if (item.open === 1) queued.push(item);
			for (const item of queued) if (landing || item.landing === 0) await drop(tx, item);
			if (row.state !== "landed")
				tx.update(branches, { branch }, { state: "closed", stop: null, waitsFor: "", changedAt: epochNow() });
			if (row.cleanup !== "done") clean(tx, row);
		};

		return {
			settings: self.queries(
				repositories,
				{
					map: settingsOf,
					reads: [
						"folder",
						"target",
						"checks",
						"setup",
						"isolate",
						"worktrees",
						"prefix",
						"push",
						"preview",
						"after",
					],
				},
				{
					one: ({ repository }: { repository: RepositoryId }) =>
						query(Repositories).where((row) => eq(row.repository, repository)),
				},
			),
			changed: self.queries(
				changes,
				{ map: ({ setting, by, at }) => ({ setting, by, at }) },
				{ ofRepository: ({ repository }: { repository: RepositoryId }) => changesIn(repository) },
			),
			stored: self.queries(
				branches,
				{ map: storedOf },
				{ ofRepository: ({ repository }: { repository: RepositoryId }) => ofRepository(repository) },
			),
			hues: self.queries(
				hues,
				{ map: ({ branch, hue }) => ({ branch, hue }) },
				{ ofRepository: ({ repository }: { repository: RepositoryId }) => huesIn(repository) },
			),
			branches: self.queries(
				branches,
				{ map: branchOf },
				{
					// Index `by_repository`: a branch's id sorts by when it was made.
					ofRepository: ({ repository }: { repository: RepositoryId }) =>
						ofRepository(repository).orderBy((row) => row.branch, "desc"),
					ofSession: ({ repository, session }: { repository: RepositoryId; session: SessionId }) =>
						query(Branches).where((row) => and(eq(row.session, session), eq(row.repository, repository))),
				},
			),
			queue: self.queries(
				submissions,
				{ map: queueItemOf },
				{ ofRepository: ({ repository }: { repository: RepositoryId }) => openIn(repository) },
			),
			landings: self.queries(
				landings,
				{ map: loggedOf },
				{
					open: ({ repository }: { repository: RepositoryId }) => loggedIn(repository, 1),
					settled: ({ repository }: { repository: RepositoryId }) => loggedIn(repository, 0),
				},
			),
			record: ({ repository, submission }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(submissions, { submission });
					if (row === undefined || row.repository !== repository) return null;
					const { branch, divergence, output } = row;
					const found = await tx.get(landings, { submission });
					const printed: { step: number; text: string }[] = [];
					for await (const { step, text } of tx.rows(outputs, outputsOf(submission))) printed.push({ step, text });
					// From before the log: what the branch still says.
					if (found === undefined && output !== "") printed.push({ step: -1, text: output });
					const last = (await tx.get(branches, { branch }))?.last;
					const landed = found?.landed ?? (last?.submission === submission ? last.landed : "");
					return {
						branch,
						divergence,
						logged: found === undefined ? null : loggedOf(found),
						landed,
						outputs: printed,
					};
				}, ctx),
			repository: ({ repository }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(repositories, { repository });
					if (row === undefined) return null;
					return { ...settingsOf(row), common: row.common, root: row.root };
				}, ctx),
			underWay: (_args, ctx) =>
				self.tx(async (tx) => {
					const found: { title: string; session: SessionId }[] = [];
					for (const state of ["starting", "landing"] as const)
						for await (const { title, session, startedBy } of tx.rows(branches, inState(state)))
							found.push({ title, session: session === NO_SESSION ? startedBy : session });
					return found;
				}, ctx),
			add: async ({ isolate, ...row }, ctx) => {
				const root = await rootFor(row.repository, runtime.value.home);
				return self.tx(async (tx) => {
					tx.put(repositories, { ...row, isolate: isolate ? 1 : 0, root, removed: 0 });
					return null;
				}, ctx);
			},
			configure: ({ repository, by, from, isolate, ...given }, ctx) =>
				ringing(
					self.tx(async (tx) => {
						const old = await tx.get(repositories, { repository });
						if (old === undefined) return null;
						for (const list of ["checks", "setup"] as const)
							if (from && given[list] && JSON.stringify(from[list]) !== JSON.stringify(old[list]))
								throw refused("somebody else changed these settings in the same moment: try again");
						const switched = isolate === undefined ? {} : { isolate: isolate ? 1 : 0 };
						const set = { ...given, ...switched };
						tx.update(repositories, { repository }, set);
						for (const setting of Object.keys(set) as SettingName[])
							if (JSON.stringify(set[setting]) !== JSON.stringify(old[setting]))
								tx.put(changes, { repository, setting, by, at: epochNow() });
						return null;
					}, ctx),
				),
			started: ({ startedBy: session, call }, ctx) =>
				self.tx(async (tx) => {
					const [row] = (await tx.page(branches, ofCall(session, call), 1)).items;
					return row === undefined ? null : branchOf(row);
				}, ctx),
			start: (args, ctx) =>
				self.tx(async (tx) => {
					const [known] = (await tx.page(branches, ofCall(args.startedBy, args.call), 1)).items;
					if (known !== undefined) return branchOf(known);
					if ((await tx.get(repositories, { repository: args.repository }))?.removed !== 0)
						throw refused("this repository was removed");
					const now = epochNow();
					const row: BranchRow = {
						...args,
						topic: await labelled(tx, args, args.topic),
						guarded: args.guarded ? 1 : 0,
						session: NO_SESSION,
						state: "starting",
						problem: "",
						prepared: 0,
						making: 0,
						last: null,
						stop: null,
						waitsFor: "",
						cleanup: "none",
						kept: "",
						work: "",
						discard: "",
						tip: "",
						asked: 0,
						gone: 0,
						archiveAt: 0,
						startedAt: now,
						changedAt: now,
					};
					tx.put(branches, row);
					tx.start(starts, { branch: args.branch }, { key: args.branch });
					return branchOf(row);
				}, ctx),
			where: ({ branch }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(branches, { branch });
					return (row && (await whereOf(tx, row))) ?? null;
				}, ctx),
			taken: ({ branch, commit }, ctx) =>
				self.tx(async (tx) => {
					const taken = (await tx.get(branches, { branch }))?.taken ?? [];
					tx.update(branches, { branch }, { taken: [...taken, commit] });
					return null;
				}, ctx),
			submitted: ({ branch, call }, ctx) =>
				self.tx(async (tx) => {
					for await (const row of tx.rows(submissions, ofBranch(branch)))
						if (row.call === call) return submittedOf(row);
					return null;
				}, ctx),
			submit: ({ branch, approval, ...args }, ctx) =>
				ringing(
					self.tx(async (tx) => {
						let before: SubmissionRow | undefined;
						for await (const row of tx.rows(submissions, ofBranch(branch))) {
							if (row.call === args.call) return submittedOf(row);
							if (row.open !== 1) continue;
							if (row.gate === "") return null;
							before = row;
						}
						const of = await tx.get(branches, { branch });
						if (of === undefined || of.cleanup === "removing" || of.cleanup === "done") return null;
						const { repository } = of;
						if ((await tx.get(repositories, { repository }))?.removed !== 0)
							throw refused("this repository was removed");
						if (before !== undefined) await drop(tx, before);
						const needed = approval || of.guarded === 1;
						const submission = uuidv7() as string as SubmissionId;
						const now = epochNow();
						const queued = { open: 1, landing: 0, landed: 0, step: "", merged: "", submittedAt: now };
						const gate = needed ? "waiting" : "";
						const row: SubmissionRow = {
							submission,
							output: "",
							repository,
							branch,
							...args,
							...queued,
							gate,
							...(needed && { approval: NOT_ASKED }),
						};
						tx.put(submissions, row);
						const working = { cleanup: "none", kept: "", work: "", discard: "" } as const;
						const guarded = needed ? 1 : 0;
						tx.update(
							branches,
							{ branch },
							{ state: "submitted", stop: null, waitsFor: "", guarded, ...working, changedAt: now },
						);
						if (needed) ask(tx, submission, of.session);
						else land(tx, repository);
						return submittedOf(row);
					}, ctx),
				),
			output: ({ submission }, ctx) =>
				self.tx(async (tx) => (await tx.get(submissions, { submission }))?.output ?? "", ctx),
			workedOn: ({ session }, ctx) =>
				self.tx(async (tx) => {
					const [row] = (await tx.page(branches, ofSession(session), 1)).items;
					return row === undefined ? null : storedOf(row);
				}, ctx),
			targetAt: ({ worktree }, ctx) =>
				self.tx(async (tx) => {
					for (const cleanup of ["none", "waiting", "kept"] as const)
						for await (const row of tx.rows(branches, cleaning(cleanup))) {
							const elsewhere = row.machine !== "";
							// A clone's folder is stored from the home folder there.
							const isIt = elsewhere ? worktree.endsWith(row.worktree.slice(1)) : worktree === row.worktree;
							if (row.worktree === "" || !isIt) continue;
							const repository = await tx.get(repositories, { repository: row.repository });
							if (repository === undefined) continue;
							return { ref: elsewhere ? `refs/remotes/${repository.target}` : refOf(repository.target) };
						}
					return { ref: "" };
				}, ctx),
			branch: ({ repository, branch }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(branches, { branch });
					return row === undefined || row.repository !== repository ? null : storedOf(row);
				}, ctx),
			conclude: ({ branch, note, quiet }, ctx) =>
				ringing(
					self.tx(async (tx) => {
						const row = await tx.get(branches, { branch });
						if (row === undefined) throw refused("this branch was removed");
						const { title, session, state, cleanup } = row;
						let waiting: SubmissionRow | undefined;
						for await (const item of tx.rows(submissions, ofBranch(branch))) if (isWaiting(item)) waiting = item;
						if (waiting !== undefined) await drop(tx, waiting);
						else if (state === "starting" || state === "submitted" || state === "landing")
							throw refused(`this branch is ${state}: wait for the outcome`);
						if (state !== "landed" && state !== "closed") {
							const at = epochNow();
							tx.update(branches, { branch }, { state: "closed", stop: null, waitsFor: "", changedAt: at });
							if (session !== NO_SESSION && row.gone === 0)
								tx.put(notes, { session, at, note, starter: quiet ? row.startedBy : NO_SESSION });
							if (!quiet)
								tellStarter(tx, row, {
									id: `concluded:${branch}:${row.asked}`,
									text: concludedText({ title, session, note }),
								});
						}
						if (cleanup === "none" || cleanup === "kept") clean(tx, row);
						return branchOf((await tx.get(branches, { branch }))!);
					}, ctx),
				),
			wait: ({ branch, for: other, own }, ctx) =>
				ringing(
					self.tx(async (tx) => {
						const row = await tx.get(branches, { branch });
						const target = await tx.get(branches, { branch: other });
						if (row === undefined || target === undefined) throw refused("this branch was removed");
						if (row.state !== "starting" && !isAtWork(row))
							throw refused(`a branch that is ${row.state} waits for no other`);
						const what = await becameOf(tx, target, false);
						// One still starting has no session to tell yet: its wait ends as soon as it has its task.
						if (what !== undefined && row.state !== "starting" && other !== branch) {
							if (!own) waited(tx, row, target, what);
							return { waiting: false, reason: `it ${what}` };
						}
						if (await leadsTo(tx, target, branch))
							throw refused("that one waits for this one already, or is itself: neither would go on");
						// A failed run is no wait: that stays, and whoever was told of it acts.
						const stop = row.stop?.kind === "failed" ? row.stop : null;
						tx.update(branches, { branch }, { waitsFor: other, stop, changedAt: epochNow() });
						return { waiting: true, reason: "" };
					}, ctx),
				),
			tell: ({ branch, call, text }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(branches, { branch });
					if (row === undefined) throw refused("this branch was removed");
					const { title, session } = row;
					tellStarter(tx, row, { id: `note:${branch}:${call}`, text: noteText({ title, session, text }) });
					return null;
				}, ctx),
			discard: ({ branch, work }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(branches, { branch });
					if (row?.cleanup !== "kept" || row.work === "" || row.work !== work)
						throw refused("this is not the work the branch is kept for: look again");
					tx.update(branches, { branch }, { discard: work });
					clean(tx, row);
					return branchOf((await tx.get(branches, { branch }))!);
				}, ctx),
			owned: ({ owners }, ctx) =>
				self.tx(async (tx) => {
					const all: RepositoryId[] = [];
					for await (const { repository } of tx.rows(repositories, query(Repositories))) all.push(repository);
					for (const repository of all)
						for await (const { submission, approval } of tx.rows(submissions, openIn(repository)))
							if (approval !== undefined && approval.by !== NOBODY && !owners.includes(approval.by))
								tx.update(submissions, { submission }, { approval: { ...approval, by: NOBODY } });
					return null;
				}, ctx),
			keepChat: ({ session, ...chat }, ctx) =>
				self.tx(async (tx) => {
					const [row] = (await tx.page(branches, ofSession(session), 1)).items;
					if (row?.gone === 0) tx.put(chats, { session, ...chat });
					return null;
				}, ctx),
			chat: ({ session }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(chats, { session });
					return row === undefined ? null : { archivedAt: row.archivedAt, said: row.said };
				}, ctx),
			note: ({ session, reader }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(notes, { session });
					const open = row?.starter === NO_SESSION || row?.starter === reader;
					return row !== undefined && open ? { at: row.at, note: row.note } : null;
				}, ctx),
			close: ({ session }, ctx) =>
				ringing(
					self.tx(async (tx) => {
						const [row] = (await tx.page(branches, ofSession(session), 1)).items;
						if (row === undefined) return null;
						tx.update(branches, { branch: row.branch }, { gone: 1 });
						dropWords(tx, session);
						await end(tx, row, false);
						return null;
					}, ctx),
				),
			retire: ({ repository }, ctx) =>
				ringing(
					self.tx(async (tx) => {
						const settings = await tx.get(repositories, { repository });
						if (settings === undefined) return null;
						if (settings.removed === 0) tx.update(repositories, { repository }, { removed: 1 });
						const rows: BranchRow[] = [];
						for await (const row of tx.rows(branches, ofRepository(repository))) rows.push(row);
						for (const row of rows) await end(tx, row, true);
						return null;
					}, ctx),
				),
			remove: ({ repository }, ctx) =>
				self.tx(async (tx) => {
					tx.update(repositories, { repository }, { removed: 2 });
					await dropRetired(tx, repository);
					return null;
				}, ctx),
		};
	});
}

/** The plugin's folder for `repository`, outside the Pi's own folders, which are hidden from sessions' files. */
async function rootFor(repository: RepositoryId, home: string): Promise<string> {
	const root = join(home, ".local", "share", "ultimate-branches", repository);
	await mkdir(root, { recursive: true, mode: 0o700 });
	return realpath(root);
}

/** The last lines of `output`, for whoever has to know why something was refused, not how it went until then. */
const lastLines = (output: string) => output.trim().split("\n").slice(-12).join("\n").slice(-1_200);

/** Why a job ended without an outcome of its own. */
function unfinished(error: { readonly kind: string; readonly error?: { readonly message: string } }): string {
	return error.kind === "restart_limit"
		? "the server stopped five times in a row while working on it"
		: `it was given up: ${error.error?.message ?? error.kind}`;
}
