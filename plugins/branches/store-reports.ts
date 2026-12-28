// The store's reports: the job that tells a session something, and where a branch's clone is, which a report may need.
import {
	type Ctx,
	type JobHandle,
	obj,
	type PiRoamPrincipal,
	reportError,
	SessionId,
	str,
	type Tx,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { SubmissionId } from "./contract.ts";
import { Clone, newPatience, type Where } from "./elsewhere.ts";
import { asideId, newsKindOf } from "./news.ts";
import { branchesPlugin } from "./plugin.ts";
import { forReaders } from "./readers.ts";
import { deliver, Report } from "./reports.ts";
import { RERUN, type Store } from "./store-context.ts";
import type { BranchRow } from "./tables.ts";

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

export function serveReports({ self, repositories, branches, submissions, runtime }: Store) {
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
	return { tell, tellStarter, whereOf, cloneOf };
}
export type Reports = ReturnType<typeof serveReports>;
