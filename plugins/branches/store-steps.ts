// The store's methods for a branch's own steps: its start, submit, waits, notes, conclusion, and its session's end.
import { type Ctx, epochNow, type Implementation, type PiRoamPrincipal, uuidv7 } from "@earendil-works/pi-roam/v1";
import { NOT_ASKED } from "./approval.ts";
import type { SubmissionId } from "./contract.ts";
import { concludedText, noteText } from "./news.ts";
import { refused } from "./own.ts";
import { branchOf, isAtWork, isWaiting, ofBranch, ofCall, ofSession, submittedOf } from "./rows.ts";
import type { Approval } from "./store-approval.ts";
import type { Cleanup } from "./store-cleanup.ts";
import type { Store } from "./store-context.ts";
import type { Hues } from "./store-hues.ts";
import type { Lander } from "./store-landing.ts";
import type { Reports } from "./store-reports.ts";
import type { Starts } from "./store-start.ts";
import type { Stops } from "./store-stops.ts";
import type { BranchesStore } from "./stored.ts";
import { type BranchRow, NO_SESSION, type SubmissionRow } from "./tables.ts";

type Members = Implementation<typeof BranchesStore, Ctx<PiRoamPrincipal>>;
type Steps = "start" | "taken" | "submit" | "conclude" | "wait" | "tell" | "discard" | "keepChat" | "close";

export function stepMethods(
	{ self, repositories, branches, submissions, chats, notes, ringing, leadsTo, becameOf }: Store,
	{
		labelled,
		start,
		tellStarter,
		clean,
		dropWords,
		ask,
		drop,
		land,
		end,
		waited,
	}: Hues &
		Starts &
		Stops &
		Pick<Reports, "tellStarter"> &
		Pick<Cleanup, "clean" | "dropWords"> &
		Pick<Approval, "ask"> &
		Pick<Lander, "drop" | "land" | "end">,
): Pick<Members, Steps> {
	return {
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
				start(tx, args.branch);
				return branchOf(row);
			}, ctx),
		taken: ({ branch, commit }, ctx) =>
			self.tx(async (tx) => {
				const taken = (await tx.get(branches, { branch }))?.taken ?? [];
				tx.update(branches, { branch }, { taken: [...taken, commit] });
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
		keepChat: ({ session, ...chat }, ctx) =>
			self.tx(async (tx) => {
				const [row] = (await tx.page(branches, ofSession(session), 1)).items;
				if (row?.gone === 0) tx.put(chats, { session, ...chat });
				return null;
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
	};
}
