// The store's job that asks the owners about a submission that needs their yes, and takes back what no longer counts.
import {
	type Context,
	type JobHandle,
	obj,
	type RequestId,
	SessionId,
	sleep,
	type Tx,
} from "@earendil-works/pi-roam/v1";
import { ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import { type Asked, awaitApproval, beforehandOf, digestOf, NOBODY, NOT_ASKED, type Waiting } from "./approval.ts";
import { newBell } from "./asking.ts";
import { type RepositoryId, SubmissionId } from "./contract.ts";
import type { Landed } from "./landing.ts";
import { branchesPlugin } from "./plugin.ts";
import { isWaiting, ofBranch, ofSession } from "./rows.ts";
import { RERUN, type Store } from "./store-context.ts";
import type { SubmissionRow } from "./tables.ts";

/** Asks the owners about a submission, and takes back requests that no longer count. */
const ApproveJob = branchesPlugin.job("approve", {
	version: 1,
	args: obj({ submission: SubmissionId, session: SessionId }),
	result: obj({}),
	persist: RERUN,
});

export function serveApproval(
	{ self, repositories, branches, submissions, runtime, bells, advance }: Store,
	{
		settle,
		land,
	}: {
		settle: (tx: Tx, row: SubmissionRow, landed: Landed) => Promise<void>;
		land: (tx: Tx, repository: RepositoryId) => void;
	},
) {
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
							beforehand: ({ session, startedBy, startedAt, who }, at) =>
								beforehandOf(advance.value, { session, startedBy, startedAt, who }, at),
							asked: (approval, target, at) =>
								whileWaiting((tx) => tx.update(submissions, { submission }, { approval, target }), at),
							approved: (by, digest, at) =>
								whileWaiting(async (tx, row) => {
									const asked = await askedOf(tx, row);
									if (row.approval?.digest !== digest || asked === undefined || digestOf(asked) !== digest)
										return;
									tx.update(submissions, { submission }, { gate: "", approval: { digest, requests: [], by } });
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
		const { session, title, startedBy, startedAt, who, askedBy, machineName: machine } = branch;
		return {
			...asked,
			session,
			// One submitted before version 3 has its card in the main conversation, under no call.
			conversation: conversation || ROOT_MAIN,
			toolCall: toolCall || branchesPlugin.name,
			title,
			startedBy,
			startedAt,
			who: who ?? null,
			askedBy,
			divergence,
			machine,
			folder: settings.folder,
			approval,
		};
	};

	return { ask, askedOf };
}
export type Approval = ReturnType<typeof serveApproval>;
