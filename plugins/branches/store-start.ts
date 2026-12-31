// The store's job that starts a branch: its worktree or clone, its setup, and its session.
import { type Context, type Ctx, epochNow, obj, type PiRoamPrincipal, type Tx } from "@earendil-works/pi-roam/v1";
import { BranchId } from "./contract.ts";
import { notStartedText } from "./news.ts";
import { plainProblem } from "./plain.ts";
import { branchesPlugin } from "./plugin.ts";
import { type Starting, startBranch } from "./starting.ts";
import type { Cleanup } from "./store-cleanup.ts";
import { RERUN, type Store, unfinished } from "./store-context.ts";
import type { Reports } from "./store-reports.ts";
import { type BranchRow, NO_SESSION } from "./tables.ts";

const StartJob = branchesPlugin.job("start", {
	version: 1,
	args: obj({ branch: BranchId }),
	result: obj({}),
	persist: RERUN,
});

export function serveStart(
	{ self, repositories, branches, runtime }: Store,
	{ tellStarter, cloneOf, clean }: Pick<Reports, "tellStarter" | "cloneOf"> & Pick<Cleanup, "clean">,
) {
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
			files: repository.files ?? [],
			target: repository.target,
			clone: await cloneOf(tx, row, ctx),
			prepared: row.prepared === 1,
			making: row.making === 1,
			session: row.session === NO_SESSION ? null : row.session,
		};
	};

	/** In `tx`: starts the start of `branch`, whose row was just put. */
	const start = (tx: Tx, branch: BranchId) => tx.start(starts, { branch }, { key: branch });
	return { start };
}
export type Starts = ReturnType<typeof serveStart>;
