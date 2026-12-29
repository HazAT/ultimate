// The store's cleanup of finished branches: the job that removes a branch's worktree, the one that archives its session
// later, what a retired repository leaves behind, and the sweep at start that takes up what a restart cut off.
import {
	type Context,
	type Ctx,
	epochNow,
	eq,
	type JobHandle,
	obj,
	type PiRoamPrincipal,
	reportError,
	type SessionId,
	sleep,
	type Tx,
} from "@earendil-works/pi-roam/v1";
import { processLock } from "@earendil-works/pi-roam/v1/server";
import { ACTS, cleanUp, type Finished } from "./cleanup.ts";
import { BranchId, READABLE_MS, type RepositoryId } from "./contract.ts";
import { keptText } from "./news.ts";
import { plainKept } from "./plain.ts";
import { branchesPlugin } from "./plugin.ts";
import { AWAY_KEPT, cleaning, isCleaning, ofRepository } from "./rows.ts";
import { RERUN, type Store, unfinished } from "./store-context.ts";
import type { Reports } from "./store-reports.ts";
import { type BranchRow, NO_SESSION } from "./tables.ts";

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
/** How often the branches whose sessions are to be archived are looked at again, in ms. */
const ARCHIVE_LOOK_MS = 60 * 60_000;
/** The pause before a branch whose machine was out of reach is cleaned up again, in ms. */
const AWAY_FOR = 2 * 60_000;

export function serveCleanup(
	{
		self,
		repositories,
		branches,
		changes,
		submissions,
		chats,
		checked,
		notes,
		hues,
		landings,
		outputs,
		runtime,
	}: Store,
	{ tellStarter, cloneOf }: Pick<Reports, "tellStarter" | "cloneOf">,
) {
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
					away: (at: Context) =>
						self.tx(async (tx) => {
							const row = await tx.get(branches, { branch });
							if (row?.cleanup === "waiting") keep(tx, row, AWAY_KEPT, "");
							// Once its removal was begun it stays so: what was put aside there was looked at.
							if (row?.cleanup === "removing") tx.update(branches, { branch }, { kept: AWAY_KEPT });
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
			// One whose machine is away is tried again later, by `AWAY_FOR`.
			if (row === undefined || !isCleaning(row) || (outcome.kind === "done" && row.kept === AWAY_KEPT)) return;
			if (outcome.kind === "failed") keep(tx, row, `it could not be cleaned up: ${unfinished(outcome.error)}`, "");
			// Asked for again after the run last looked.
			else tx.start(cleans, { branch }, { key: branch });
		},
	});
	const archives: JobHandle<{ branch: BranchId }, unknown, undefined> = self.job(ArchiveJob, {
		run: async ({ branch }, ctx) => {
			const row = await self.tx((tx) => tx.get(branches, { branch }), ctx);
			if (row === undefined || row.cleanup !== "done" || row.archiveAt === 0 || row.archiveAt > epochNow())
				return {};
			// One archived meanwhile, by a person, stays as they left it, also once they restore it.
			await ACTS.idle(row, ctx);
			await ACTS.archive(row, runtime.value.host, ctx);
			await self.tx(async (tx) => {
				const now = await tx.get(branches, { branch });
				if (now?.cleanup !== "done" || now.archiveAt !== row.archiveAt) return;
				tx.update(branches, { branch }, { archiveAt: 0 });
				await dropRetired(tx, now.repository);
			}, ctx);
			return {};
		},
		finish: (outcome) => {
			// Tried again within the hour.
			if (outcome.kind === "failed") reportError(`branches: archiving branch ${outcome.args.branch}`, outcome.error);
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
		tx.delete(checked, { session });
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
		}, ctx),
	);
	// What waits for its machine is tried again by a new run: one asleep until the machine is back would count each crash
	// meanwhile, and five in a row end it (`restart_limit`).
	self.onLive(async (ctx) => {
		for (;;) {
			await sleep(AWAY_FOR, ctx);
			await self.tx(async (tx) => {
				const found: BranchRow[] = [];
				for (const state of ["kept", "removing"] as const)
					for await (const row of tx.rows(branches, cleaning(state))) if (row.kept === AWAY_KEPT) found.push(row);
				for (const { branch, cleanup } of found) {
					if (cleanup === "kept") tx.update(branches, { branch }, { cleanup: "waiting" });
					tx.start(cleans, { branch }, { key: branch });
				}
			}, ctx);
		}
	});
	// The archive's job starts only once it is due: a persisted run asleep for days would count each crash meanwhile,
	// and five in a row end it (`restart_limit`).
	self.onLive(async (ctx) => {
		for (;;) {
			const next = await self.tx(async (tx) => {
				let next = epochNow() + ARCHIVE_LOOK_MS;
				for await (const { branch, archiveAt } of tx.rows(branches, cleaning("done")))
					if (archiveAt !== 0 && archiveAt <= epochNow()) tx.start(archives, { branch }, { key: branch });
					else if (archiveAt !== 0) next = Math.min(next, archiveAt);
				return next;
			}, ctx);
			await sleep(next - epochNow(), ctx);
		}
	});

	return { clean, dropWords, dropRetired };
}
export type Cleanup = ReturnType<typeof serveCleanup>;
