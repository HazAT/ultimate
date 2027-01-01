// The store's watch over branches at work: what stopped, whom that is told, the job that asks the owners about it, and
// the end of waits for another branch.
import {
	type Context,
	type Ctx,
	epochNow,
	type JobHandle,
	obj,
	type PiRoamPrincipal,
	SessionId,
	sleep,
	type Tx,
} from "@earendil-works/pi-roam/v1";
import { newBell } from "./asking.ts";
import { BranchId } from "./contract.ts";
import { againText, noteText, stoppedText, WAITED, waitedText } from "./news.ts";
import { branchesPlugin } from "./plugin.ts";
import { cleaning, inState, isAtWork, ofSession } from "./rows.ts";
import { type AskedStop, type AtWork, askAboutStop, type Kept, rests, type Stop, watchStops } from "./stops.ts";
import { RERUN, type Store } from "./store-context.ts";
import type { Reports } from "./store-reports.ts";
import { type BranchRow, NO_SESSION } from "./tables.ts";

/** Asks the owners about a branch whose session stopped, and takes back requests that no longer count. */
const StoppedJob = branchesPlugin.job("stopped", {
	version: 1,
	args: obj({ branch: BranchId, session: SessionId }),
	result: obj({}),
	persist: RERUN,
});

export function serveStops(
	{ self, branches, runtime, wakes, fallbacks, bells, ringing, hearsOf, becameOf }: Store,
	{ tell, tellStarter }: Pick<Reports, "tell" | "tellStarter">,
) {
	/** In `tx`: branch `branch` while its session is to do the next step. */
	const atWork = async (tx: Tx, branch: BranchId) => {
		const row = await tx.get(branches, { branch });
		return row !== undefined && isAtWork(row) ? row : undefined;
	};
	/** In `tx`: the starter of `row`'s branch hears of the stop, once, also when a summary of the conversation came after it. */
	const tellStopped = (tx: Tx, row: BranchRow, { active, answered, reason }: Stop) =>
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
				fallbacks: () => fallbacks.value,
				moved: (branch, { before, now, provider }, active, at) =>
					self.tx(async (tx) => {
						const row = await atWork(tx, branch);
						if (row === undefined) return;
						const { title, session } = row;
						const text = `Its model, ${before}, wasn't available, so it was moved to the fallback set under Model families: ${now}, through ${provider}, which reads its whole chat from now on, code included. It was told to go on, and stays on that model until somebody moves it back.`;
						tellStarter(tx, row, {
							id: `note:${branch}:fallback:${active}`,
							text: noteText({ title, session, text }),
						});
					}, at),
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
							if (stop.starter === "told") tellStopped(tx, row, stop);
							if (stop.inbox === "open") askStop(tx, row);
						}, at),
					),
				went: (branch, at) =>
					ringing(
						self.tx(async (tx) => {
							if ((await atWork(tx, branch)) !== undefined) tx.update(branches, { branch }, { stop: null });
						}, at),
					),
				kept: (at) =>
					self.tx(async (tx) => {
						const found: Kept[] = [];
						for await (const { branch, state, session, changedAt } of tx.rows(branches, cleaning("kept")))
							if (state === "closed" && session !== NO_SESSION)
								found.push({ branch, session, since: changedAt });
						return found;
					}, at),
				resumed: (branch, since, at) =>
					self.tx(async (tx) => {
						const row = await tx.get(branches, { branch });
						if (row?.state !== "closed" || row.cleanup !== "kept" || row.changedAt !== since) return;
						const working = { cleanup: "none", kept: "", work: "", discard: "" } as const;
						tx.update(branches, { branch }, { state: "working", stop: null, ...working, changedAt: epochNow() });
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

	/** Whether `session`'s branch is at work and nothing wakes its session once the run of its main conversation ends. */
	const resting = async (session: SessionId, ctx: Ctx<PiRoamPrincipal>) => {
		const alone = await self.tx(async (tx) => {
			const [row] = (await tx.page(branches, ofSession(session), 1)).items;
			if (row === undefined || !isAtWork(row) || row.waitsFor !== "") return false;
			const heard = await hearsOf(tx, row);
			return !heard.waits && heard.waitsFor.length === 0;
		}, ctx);
		return alone && rests(session, wakes.value, runtime.value.host, ctx);
	};

	return { waited, resting };
}
export type Stops = ReturnType<typeof serveStops>;
