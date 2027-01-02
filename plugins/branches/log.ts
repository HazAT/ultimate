// The lander's log: what it did with each submission, step by step, and the end of what its commands printed. It is written
// beside the landing and never decides anything about it: a write that fails is reported, and the landing goes on.
import {
	and,
	type Ctx,
	type EpochMs,
	epochNow,
	eq,
	type PiRoamPrincipal,
	query,
	reportError,
	type Tx,
} from "@earendil-works/pi-roam/v1";
import type { Logged, RepositoryId, Step, SubmissionId } from "./contract.ts";
import type { Landed, Log } from "./landing.ts";
import { withoutFolders } from "./plain.ts";
import {
	type LandingRow,
	Landings,
	type Opened,
	Outputs,
	type Repositories,
	type SubmissionRow,
	type Submissions,
} from "./tables.ts";

/** How many landings a repository's log keeps. What a command printed is cut before it gets here (`../shared/command.ts`). */
const KEPT = 200;
/** How many settled landings the log holds at most: the rest beside the one that starts. */
export const SETTLED_KEPT = KEPT - 1;

const NEVER = 0 as EpochMs;

type Tables = {
	readonly repositories: Opened<typeof Repositories>;
	readonly submissions: Opened<typeof Submissions>;
	readonly landings: Opened<typeof Landings>;
	readonly outputs: Opened<typeof Outputs>;
};
type Write = (write: (tx: Tx) => Promise<void>, ctx: Ctx<PiRoamPrincipal>) => Promise<void>;

/** Index `by_open`. */
export const loggedIn = (repository: RepositoryId, open: 0 | 1) =>
	query(Landings)
		.where((row) => and(eq(row.repository, repository), eq(row.open, open)))
		.orderBy((row) => row.submission, "desc");
export const outputsOf = (submission: SubmissionId) =>
	query(Outputs)
		.where((row) => eq(row.submission, submission))
		.orderBy((row) => row.step);

export function newLog({ repositories, submissions, landings, outputs }: Tables, write: Write): Log {
	const safely: Write = async (change, ctx) => {
		try {
			await write(change, ctx);
		} catch (error) {
			if (!ctx.abortSignal?.aborted) reportError("branches: the lander's log", error, ctx);
		}
	};
	const forget = (tx: Tx, submission: SubmissionId) =>
		tx.deleteWhere(outputs, (row) => eq(row.submission, submission));
	return {
		begin: (submission, planned, ctx) =>
			safely(async (tx) => {
				const row = await tx.get(submissions, { submission });
				if (row === undefined) return;
				const before = await tx.get(landings, { submission });
				const steps = planned.map((step): Step => ({ ...step, state: "waiting", at: NEVER, took: 0 }));
				tx.put(landings, {
					...(before ?? rowOf(row)),
					startedAt: before?.startedAt || epochNow(),
					tries: (before?.tries ?? 0) + 1,
					steps,
				});
				forget(tx, submission);
				let kept = 0;
				for await (const { submission: old } of tx.rows(landings, loggedIn(row.repository, 0))) {
					if (++kept < KEPT) continue;
					tx.delete(landings, { submission: old });
					forget(tx, old);
				}
			}, ctx),
		at: (submission, { kind, command }, ctx) =>
			safely(async (tx) => {
				const row = await tx.get(landings, { submission });
				if (row === undefined) return;
				const at = epochNow();
				const steps = row.steps.map((step) => over(step, "passed", at));
				const running: Step = { kind, command, state: "running", at, took: 0 };
				const planned = steps.findIndex(
					(step) => step.state === "waiting" && step.kind === kind && step.command === command,
				);
				// A setup command nobody planned comes right after what is done.
				if (planned < 0) steps.splice(steps.findLastIndex(({ state }) => state !== "waiting") + 1, 0, running);
				else steps[planned] = running;
				tx.update(landings, { submission }, { steps });
			}, ctx),
		said: (submission, output, ctx) =>
			safely(async (tx) => {
				const row = await tx.get(landings, { submission });
				const step = row?.steps.findIndex(({ state }) => state === "running") ?? -1;
				if (row === undefined || step < 0 || output === "") return;
				const { repository } = row;
				const settings = await tx.get(repositories, { repository });
				const folders = settings ? [settings.folder, settings.common, settings.root, settings.worktrees] : [];
				tx.put(outputs, { submission, step, repository, text: withoutFolders(output, folders) });
			}, ctx),
	};
}

/** In `tx`, which settles submission `row`: how it ended; `landed` missing: it was withdrawn. */
export async function logEnd({ landings }: Tables, tx: Tx, row: SubmissionRow, landed?: Landed): Promise<void> {
	try {
		const { submission } = row;
		const now = epochNow();
		const before = (await tx.get(landings, { submission })) ?? rowOf(row);
		const unpushed = landed?.kind === "landed" && landed.push.state === "failed";
		tx.put(landings, {
			...before,
			open: 0,
			endedAt: now,
			outcome: landed?.kind ?? "withdrawn",
			reason: landed?.kind === "failed" ? landed.reason : "",
			landed: landed?.kind === "landed" ? landed.commit : "",
			push: landed?.kind === "landed" ? landed.push.state : "none",
			pushReason: landed?.kind === "landed" ? landed.push.reason : "",
			steps: before.steps.map((step) =>
				over(step, landed?.kind === "landed" && !(unpushed && step.kind === "push") ? "passed" : "failed", now),
			),
		});
	} catch (error) {
		// Refused before it was staged, so the rest of the transaction stands.
		reportError(`branches: the lander's log of ${row.submission}`, error);
	}
}

/** `step`, ended `state` at `at` if it was under way. */
const over = (step: Step, state: "passed" | "failed", at: number): Step =>
	step.state === "running" ? { ...step, state, took: Math.max(0, at - step.at) } : step;

const rowOf = ({ submission, repository, branch, commit, target, submittedAt }: SubmissionRow): LandingRow => ({
	submission,
	repository,
	branch,
	commit,
	target,
	submittedAt,
	startedAt: NEVER,
	endedAt: NEVER,
	open: 1,
	outcome: "landing",
	reason: "",
	landed: "",
	push: "none",
	pushReason: "",
	tries: 0,
	steps: [],
});

export function loggedOf({ repository: _, open: __, push, pushReason, ...row }: LandingRow): Logged {
	return { ...row, push: { state: push, reason: pushReason } };
}
