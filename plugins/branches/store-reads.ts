// The store's members that only read: its named queries, and the methods that look something up.
import {
	and,
	type Ctx,
	type EpochMs,
	eq,
	type Implementation,
	type PiRoamPrincipal,
	query,
	type SessionId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { refOf } from "../shared/git.ts";
import type { Step } from "../shared/steps.ts";
import type { RepositoryId } from "./contract.ts";
import { loggedIn, loggedOf, outputsOf } from "./log.ts";
import {
	branchOf,
	changesIn,
	cleaning,
	huesIn,
	inState,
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
import { runOf, runsOf } from "./store-background.ts";
import type { Store } from "./store-context.ts";
import type { Reports } from "./store-reports.ts";
import type { BranchesStore } from "./stored.ts";
import { Branches, Chats, NO_SESSION, Repositories } from "./tables.ts";

type Members = Implementation<typeof BranchesStore, Ctx<PiRoamPrincipal>>;
type Reads =
	| "settings"
	| "changed"
	| "stored"
	| "hues"
	| "branches"
	| "queue"
	| "landings"
	| "backgroundRuns"
	| "lastChecks"
	| "record"
	| "repository"
	| "underWay"
	| "started"
	| "where"
	| "submitted"
	| "output"
	| "workedOn"
	| "targetAt"
	| "branch"
	| "chat"
	| "steps"
	| "findSteps"
	| "note";

export function reads(
	{ self, repositories, branches, changes, submissions, chats, notes, hues, landings, outputs, background }: Store,
	{ whereOf }: Pick<Reports, "whereOf">,
): Pick<Members, Reads> {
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
					"files",
					"tools",
					"background",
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
		backgroundRuns: self.queries(
			background,
			{ map: runOf },
			{ ofRepository: ({ repository }: { repository: RepositoryId }) => runsOf(repository) },
		),
		lastChecks: ({ repository }, ctx) =>
			self.tx(async (tx) => {
				const [row] = (await tx.page(background, runsOf(repository), 1)).items;
				if (row === undefined) return null;
				const { state, why, commit, reason, queuedAt, endedAt, logs } = row;
				const steps = row.steps.map(({ kind, command, state, took }, at) => ({
					kind,
					command,
					state,
					took,
					log: logs.find((file) => file.endsWith(`-${at}.log`)) ?? "",
				}));
				return { state, why, commit, reason, queuedAt, endedAt, steps };
			}, ctx),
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
		started: ({ startedBy: session, call }, ctx) =>
			self.tx(async (tx) => {
				const [row] = (await tx.page(branches, ofCall(session, call), 1)).items;
				return row === undefined ? null : branchOf(row);
			}, ctx),
		where: ({ branch }, ctx) =>
			self.tx(async (tx) => {
				const row = await tx.get(branches, { branch });
				return (row && (await whereOf(tx, row))) ?? null;
			}, ctx),
		submitted: ({ branch, call }, ctx) =>
			self.tx(async (tx) => {
				for await (const row of tx.rows(submissions, ofBranch(branch)))
					if (row.call === call) return submittedOf(row);
				return null;
			}, ctx),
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
		chat: ({ session }, ctx) =>
			self.tx(async (tx) => {
				const row = await tx.get(chats, { session });
				return row === undefined ? null : { archivedAt: row.archivedAt, said: row.said };
			}, ctx),
		steps: ({ session }, ctx) =>
			self.tx(async (tx) => {
				const row = await tx.get(chats, { session });
				const [branch] = (await tx.page(branches, ofSession(session), 1)).items;
				if (row?.steps === undefined || branch === undefined) return null;
				return {
					archivedAt: row.archivedAt,
					project: branch.project,
					steps: row.steps,
					helpers: row.helpers ?? [],
				};
			}, ctx),
		findSteps: ({ words, limit }, ctx) =>
			self.tx(async (tx) => {
				const has = (step: Step) => {
					const all = [step.who, step.text, step.tool ?? "", step.args ?? "", step.result ?? ""];
					const text = all.join("\n").toLowerCase();
					return words.every((word) => text.includes(word));
				};
				// Only the newest that fit are held: there are many steps.
				let rows: { session: SessionId; archivedAt: EpochMs; steps: { conversation: string; step: Step }[] }[] = [];
				for await (const { session, archivedAt, steps, helpers } of tx.rows(chats, query(Chats))) {
					const all = [{ conversation: "", steps: steps ?? [] }, ...(helpers ?? [])];
					const fit = all
						.flatMap(({ conversation, steps }) => steps.filter(has).map((step) => ({ conversation, step })))
						.sort((a, b) => a.step.at - b.step.at)
						.slice(-limit)
						.reverse();
					if (fit.length === 0) continue;
					rows.push({ session, archivedAt, steps: fit });
					rows.sort((a, b) => b.archivedAt - a.archivedAt);
					// Those older than enough to fill `limit` go.
					let held = 0;
					const enough = rows.findIndex((row) => {
						held += row.steps.length;
						return held >= limit;
					});
					if (enough >= 0) rows = rows.slice(0, enough + 1);
				}
				const found: {
					session: SessionId;
					project: WorkspaceId;
					archivedAt: EpochMs;
					conversation: string;
					step: Step;
				}[] = [];
				for (const { session, archivedAt, steps } of rows.sort((a, b) => b.archivedAt - a.archivedAt)) {
					const [branch] = (await tx.page(branches, ofSession(session), 1)).items;
					if (branch === undefined) continue;
					for (const { conversation, step } of steps) {
						if (found.length >= limit) return found;
						found.push({ session, project: branch.project, archivedAt, conversation, step });
					}
				}
				return found;
			}, ctx),
		note: ({ session, reader }, ctx) =>
			self.tx(async (tx) => {
				const row = await tx.get(notes, { session });
				const open = row?.starter === NO_SESSION || row?.starter === reader;
				return row !== undefined && open ? { at: row.at, note: row.note } : null;
			}, ctx),
	};
}
