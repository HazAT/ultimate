// The store's lander: the job that lands a repository's queue one submission after the other, how a submission ends,
// and how a branch's end drops what it had queued.
import { epochNow, type JobHandle, obj, type Tx } from "@earendil-works/pi-roam/v1";
import { isClosed } from "../shared/closed.ts";
import { digestOf, NOT_ASKED } from "./approval.ts";
import { type Outcome, RepositoryId } from "./contract.ts";
import { type Landed, type Landing, landAll } from "./landing.ts";
import { logEnd } from "./log.ts";
import { landedText, notLandedText } from "./news.ts";
import { plainPush, withoutFolders } from "./plain.ts";
import { branchesPlugin } from "./plugin.ts";
import { ofBranch, openIn } from "./rows.ts";
import type { Approval } from "./store-approval.ts";
import type { Cleanup } from "./store-cleanup.ts";
import { RERUN, type Store, unfinished } from "./store-context.ts";
import type { Reports } from "./store-reports.ts";
import type { BranchRow, SubmissionRow } from "./tables.ts";

const LandJob = branchesPlugin.job("land", {
	version: 1,
	args: obj({ repository: RepositoryId }),
	result: obj({}),
	persist: RERUN,
});

export function serveLanding(
	{ self, repositories, branches, submissions, logged, log, runtime }: Store,
	{
		tell,
		tellStarter,
		clean,
		ask,
		askedOf,
	}: Pick<Reports, "tell" | "tellStarter"> & Pick<Cleanup, "clean"> & Pick<Approval, "ask" | "askedOf">,
) {
	/** The next one for the lander: those that wait for an owner hold up nobody. */
	const firstOpen = async (tx: Tx, repository: RepositoryId) => {
		for await (const row of tx.rows(submissions, openIn(repository))) if (row.gate === "") return row;
		return undefined;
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

	return { settle, land, drop, end };
}
export type Lander = ReturnType<typeof serveLanding>;

/** The last lines of `output`, for whoever has to know why something was refused, not how it went until then. */
const lastLines = (output: string) => output.trim().split("\n").slice(-12).join("\n").slice(-1_200);
