// The store's rows: the queries that find them, each on an index of `tables.ts`, and what the rest of the plugin gets of them.
import { and, eq, query, type SessionId } from "@earendil-works/pi-roam/v1";
import { unmarked } from "../shared/first-words.ts";
import {
	type Branch,
	type BranchId,
	NO_BACKGROUND,
	type QueueItem,
	type RepositoryId,
	type RepositorySettings,
	type Submitted,
	WAITING,
} from "./contract.ts";
import { AWAY } from "./plain.ts";
import { stoppedOf } from "./stops.ts";
import type { StoredBranch } from "./stored.ts";
import {
	Branches,
	type BranchRow,
	Changes,
	Hues,
	NO_SESSION,
	type RepositoryRow,
	type SubmissionRow,
	Submissions,
} from "./tables.ts";

export const ofCall = (session: SessionId, call: string) =>
	query(Branches).where((row) => and(eq(row.startedBy, session), eq(row.call, call)));
export const startedIn = (session: SessionId) => query(Branches).where((row) => eq(row.startedBy, session));
export const ofSession = (session: SessionId) => query(Branches).where((row) => eq(row.session, session));
export const ofRepository = (repository: RepositoryId) =>
	query(Branches).where((row) => eq(row.repository, repository));
export const huesIn = (repository: RepositoryId) =>
	query(Hues)
		.where((row) => eq(row.repository, repository))
		.orderBy((row) => row.given);
export const changesIn = (repository: RepositoryId) => query(Changes).where((row) => eq(row.repository, repository));
export const cleaning = (cleanup: BranchRow["cleanup"]) => query(Branches).where((row) => eq(row.cleanup, cleanup));
export const inState = (state: BranchRow["state"]) => query(Branches).where((row) => eq(row.state, state));
export const ofBranch = (branch: BranchId) => query(Submissions).where((row) => eq(row.branch, branch));
export const openIn = (repository: RepositoryId) =>
	query(Submissions)
		.where((row) => and(eq(row.repository, repository), eq(row.open, 1)))
		.orderBy((row) => row.submission);

/** Whether a finished branch is still to be cleaned up. */
export const isCleaning = ({ cleanup }: BranchRow) => cleanup === "waiting" || cleanup === "removing";
/** Whether a submission waits for an owner's yes. */
export const isWaiting = (row: SubmissionRow) => row.open === 1 && row.gate === "waiting";

/**
 * Whether a branch's session is to do the next step: it works on the task, or on what the lander refused. One that could
 * not start did neither.
 */
export const isAtWork = ({ state, session, problem, cleanup }: BranchRow) =>
	(state === "working" || (state === "failed" && problem === "")) && session !== NO_SESSION && cleanup === "none";

/** Why a finished branch stays whose machine is out of reach. */
export const AWAY_KEPT = `${AWAY}. It is tried again`;

export function settingsOf(row: Pick<RepositoryRow, keyof RepositorySettings>): RepositorySettings {
	const { folder, target, checks, setup, isolate, worktrees, prefix, push, preview, after, files, tools, background } =
		row;
	return {
		folder,
		target,
		checks,
		setup,
		isolate: isolate === 1,
		worktrees,
		prefix,
		push,
		preview,
		after,
		files: files ?? [],
		tools: tools ?? [],
		background: background ?? NO_BACKGROUND,
	};
}

export function branchOf(row: BranchRow): Branch {
	const { branch, title, topic, gitBranch, worktree, startedBy, state, problem, last, startedAt, changedAt } = row;
	const kept = row.cleanup === "kept";
	const why = kept || (row.cleanup === "removing" && row.kept === AWAY_KEPT);
	return {
		branch,
		session: row.session === NO_SESSION ? null : row.session,
		// One from before titles were stored without Markdown's marks.
		title: unmarked(title),
		topic,
		// From the colours, by `sight.ts`.
		hue: null,
		gitBranch,
		worktree,
		machine: row.machineName,
		machineId: row.machine,
		startedBy,
		who: row.who ?? null,
		why: row.why,
		state,
		problem,
		stopped: stoppedOf(row.stop),
		waitsFor: row.waitsFor || null,
		last,
		cleanup: { state: row.cleanup, reason: why ? row.kept : "", work: kept ? row.work : "" },
		startedAt,
		changedAt,
	};
}

export const storedOf = (row: BranchRow): StoredBranch => ({ branch: branchOf(row), gone: row.gone === 1 });

export function queueItemOf(row: SubmissionRow): QueueItem {
	const { submission, branch, commit, divergence, gate, landing, submittedAt } = row;
	const state = gate === "waiting" ? "waiting" : landing === 1 ? "landing" : "queued";
	const step = state === "waiting" ? WAITING : row.step;
	// Its steps come from the log (`sight.ts`).
	return { submission, branch, commit, divergence, state, step, steps: [], tries: 0, submittedAt };
}

export function submittedOf({ submission, commit, target, approval }: SubmissionRow): Submitted {
	return { submission, commit, target, approval: approval !== undefined };
}
