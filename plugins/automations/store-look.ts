// The store's looks: the job that runs an automation's script and keeps what it found, and the method that tries a script
// once without keeping anything.
import {
	arr,
	bool,
	type Ctx,
	EpochMs,
	epochNow,
	epochOf,
	type Implementation,
	int,
	type JobHandle,
	lit,
	obj,
	type PiRoamPrincipal,
	reportError,
	type Static,
	str,
	type Tx,
	union,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { AutomationId, News, Problem } from "./contract.ts";
import { deliver, failingOf, standing } from "./delivery.ts";
import type { Verdict } from "./judge.ts";
import { automationsPlugin } from "./plugin.ts";
import { mayLook, stillMay } from "./rights.ts";
import { keepRun, lastOf, runsOf } from "./runs.ts";
import type { Tell } from "./store-cards.ts";
import type { Store } from "./store-context.ts";
import type { NewsParts } from "./store-news.ts";
import { automationOf, resting } from "./store-rows.ts";
import type { Row } from "./store-tables.ts";
import type { AutomationsStore } from "./stored.ts";

/** So many failed looks in a row are told to a person. */
const FAILED = 4;
/** A plugin's own look that fails is tried again after this long, and told once it has failed for a day, in ms. */
const OWN_AGAIN = 60 * 60_000;
const OWN_FAILED = 24 * 60 * 60_000;

type Fire = { automation: AutomationId; fire: number };

/** One look: runs the script, and with its end stores what it has seen, the run, and the order to pass news on. */
const LookJob = automationsPlugin.job("look", {
	version: 3, // what a plugin's own look did
	args: obj({ automation: AutomationId, fire: int({ min: 1 }) }),
	result: union([
		obj({ kind: lit("over") }),
		obj({ kind: lit("stopped"), problem: Problem }),
		obj({ kind: lit("failed"), at: EpochMs, ms: int(), why: str(), signedOut: bool() }),
		obj({
			kind: lit("looked"),
			at: EpochMs,
			ms: int(),
			known: str(),
			news: arr(News),
			more: int(),
			over: str(),
			line: str(),
		}),
	]),
	persist: { resume: "rerun" },
});

/** What wakes an automation's session once its failures are told to a person; `mark`: the row's `told` it is for. */
const Failing = obj({
	automation: AutomationId,
	mark: int(),
	why: str(),
	count: int(),
	since: EpochMs,
	signedOut: bool(),
});
type Failing = Static<typeof Failing>;
/** Wakes it: once per stretch, and for a sign-in that is gone. */
const FailingJob = automationsPlugin.job("failing", {
	version: 1,
	args: Failing,
	result: obj({}),
	persist: { resume: "rerun" },
});

export function serveLooks(
	{ self, rows, runs, runtime, wake, inTurn, looked, ownLooked, forget, rehome, pausedBy }: Store,
	{ tell, quiet, settled, passNews }: { tell: Tell } & Pick<NewsParts, "quiet" | "settled" | "passNews">,
) {
	const failingJobs: JobHandle<Failing, unknown, undefined> = self.job(FailingJob, {
		run: async (failing, ctx) => {
			const { automation, mark } = failing;
			await deliver(
				{ automation },
				{
					// A look that worked, or a pause, since: there is nothing to tell any more.
					get: (at) =>
						self.tx(async (tx) => {
							const row = await tx.get(rows, { automation });
							return row?.told === mark && row.state !== "paused" ? automationOf(row) : undefined;
						}, at),
					gone: (session, at) => forget(session, at),
					settled: rehome,
					sent: async () => {},
					paused: (problem, at) => pausedBy(automation, problem, at),
				},
				(now) => failingOf(now, failing),
				runtime.value.host,
				ctx,
			);
			return {};
		},
		finish: (outcome, tx) => {
			// Cut off by a crash, which says nothing about the failure: it still has to arrive.
			if (outcome.kind === "failed")
				tx.start(failingJobs, outcome.args, { key: `${outcome.args.automation}:${outcome.args.mark}` });
		},
	});
	const lookJobs: JobHandle<Fire, unknown, undefined> = self.job(LookJob, {
		run: async ({ automation, fire }, ctx) => {
			const first = await self.tx((tx) => tx.get(rows, { automation }), ctx);
			// A plugin's own look takes no turn of the scripts: it may take hours.
			const turn = (first?.look?.plugin ?? null) === null ? inTurn : <T>(_: unknown, act: () => Promise<T>) => act();
			return turn(ctx, async () => {
				const row = await self.tx((tx) => tx.get(rows, { automation }), ctx);
				if (row?.look === undefined || fire <= row.calledOff) return { kind: "over" as const };
				const { plugin } = row.look;
				const at = epochNow();
				const ended = (why: string) => ({
					kind: "failed" as const,
					at,
					ms: epochNow() - at,
					why,
					signedOut: false,
				});
				let problem: Problem | "gone";
				try {
					problem = await standing(automationOf(row), runtime.value.host, ctx);
					// A plugin's code is trusted: no script of anybody's runs.
					if (problem === "none" && plugin === null && !(await mayLook(row.setBy, row.session, ctx)))
						problem = "machine";
				} catch (error) {
					if (ctx.abortSignal?.aborted) throw error;
					reportError("automations: asking who may look", error, ctx);
					return ended("nobody could say whether it still may look");
				}
				if (problem === "gone") {
					await forget(row.session, ctx);
					return { kind: "over" as const };
				}
				if (problem !== "none") return { kind: "stopped" as const, problem };
				const now =
					plugin === null
						? await looked(row.look.script, row.known, automation, ctx)
						: await ownLooked(plugin, fire, ctx);
				if (!now.ok) return { ...ended(now.why), signedOut: now.signedOut };
				const { seen: known, news, more, over, line } = now;
				return { kind: "looked" as const, at, ms: epochNow() - at, known, news, more, over, line };
			});
		},
		finish: async (outcome, tx) => {
			wake();
			const { automation, fire } = outcome.args;
			const row = await tx.get(rows, { automation });
			if (row?.look === undefined) return;
			const own = row.look.plugin !== null;
			// Fired again meanwhile: those looks are one. A plugin's own took them in.
			if (row.fires > fire && !own) tx.start(lookJobs, { automation, fire: row.fires }, { key: automation });
			// Paused or given another script meanwhile: what this one saw doesn't count.
			if (fire <= row.calledOff) return;
			const why = "it was cut off before it ended";
			const result =
				outcome.kind === "done"
					? outcome.result
					: { kind: "failed" as const, at: epochNow(), ms: 0, why, signedOut: false };
			if (result.kind === "over") return;
			if (result.kind === "stopped")
				return void tx.update(rows, { automation }, { ...resting, state: "paused", problem: result.problem });
			const { at, ms } = result;
			const changes = row.changes + 1;
			if (result.kind === "failed") {
				const { why: line, signedOut } = result;
				const ended = { outcome: "failed" as const, line, news: [], more: 0, over: "", at, ms };
				const kept = await keepRun(tx, runs, automation, ended);
				const failures = row.failures + 1;
				const set: Partial<Row> = { last: lastOf(kept), failures, changes };
				Object.assign(set, quiet(tx, row, at));
				if (own && row.state === "on") set.nextAt = epochOf(Math.min(row.nextAt, at + OWN_AGAIN));
				// A sign-in that is gone is something to do: it is told also where the failures were already.
				const failing = own ? at - (await failingSince(tx, runs, automation)) < OWN_FAILED : failures < FAILED;
				const isTold = signedOut ? row.told < 0 : row.told !== 0 || failing;
				if (!isTold && row.state !== "paused") {
					set.told = signedOut ? -fire : fire;
					const says = { run: kept.run, line, count: failures };
					tell(tx, row, signedOut ? "signedOut" : "failed", set.told, says);
					const since = await failingSince(tx, runs, automation);
					const told = { automation, mark: set.told, why: line, count: failures, since, signedOut };
					tx.start(failingJobs, told, { key: `${automation}:${set.told}` });
				}
				return void tx.update(rows, { automation }, set);
			}
			const { known, news, more, line } = result;
			const { question, to } = row.look;
			const isNew = news.length > 0;
			const ended = isNew ? (question === null ? "passed" : "judging") : line === "" ? "nothing" : "update";
			// One that is paused or ended already has nothing to end; one that looks a single time is done as it fires.
			const over = row.state === "on" || row.schedule.kind === "once" ? result.over : "";
			const kept = await keepRun(tx, runs, automation, { outcome: ended, line, news, more, over, at, ms });
			const last = { last: lastOf(kept), ...(isNew ? { lastNews: lastOf(kept) } : {}) };
			const then = over === "" ? row : { ...row, ...resting, state: "done" as const };
			const set: Partial<Row> = { known, failures: 0, told: 0, changes, ...last };
			if (over !== "") Object.assign(set, resting, { state: "done", calledOff: row.fires });
			if (ended !== "judging") Object.assign(set, settled(tx, then, kept));
			tx.update(rows, { automation }, set);
			if (isNew && (question !== null || to === "agent"))
				passNews(tx, { automation, run: kept.run, fire, text: row.text, question, news, more });
		},
	});
	return { lookJobs };
}

/** When the failures of `automation` in a row began. */
async function failingSince(tx: Tx, runs: Store["runs"], automation: AutomationId): Promise<number> {
	let since = epochNow() as number;
	for await (const run of tx.rows(runs, runsOf(automation))) {
		if (run.outcome !== "failed") break;
		since = run.times[0]!;
	}
	return since;
}

/** Runs a script of `by` once for `session`, keeping nothing. */
export function attemptMethod({
	runtime,
	inTurn,
	looked,
	judged,
}: Store): Pick<Implementation<typeof AutomationsStore, Ctx<PiRoamPrincipal>>, "attempt"> {
	return {
		attempt: async ({ session, look: { script, question }, seen: known, by }, ctx) => {
			const tried = await inTurn(ctx, async () => {
				const { host } = runtime.value;
				if (!(await stillMay(host, by, session, null, ctx)) || !(await mayLook(by, session, ctx))) return null;
				const at = epochNow();
				const found = await looked(script, known, `try-${uuidv7()}`, ctx);
				return { found, ms: epochNow() - at };
			});
			if (tried === null) return null;
			const { found, ms } = tried;
			if (!found.ok)
				return {
					outcome: "failed",
					line: found.why,
					news: [],
					more: 0,
					ms,
					seen: "",
					signedOut: found.signedOut,
					over: "",
				};
			const { seen, news, more, over } = found;
			const answer = { news, more, ms, seen, signedOut: false, over };
			if (news.length === 0) return { outcome: "nothing", line: "", ...answer };
			const verdict: Verdict =
				question === null ? { outcome: "passed", line: "" } : await judged({ session, question, news }, ctx);
			return { ...verdict, ...answer };
		},
	};
}
