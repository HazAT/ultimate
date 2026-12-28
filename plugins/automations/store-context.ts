// What every part of the store (`store.ts`) shares: its tables, the wake of its loop, the scripts under way, the model's
// verdicts, and what pauses or drops automations.
import { join } from "node:path";
import {
	and,
	type Context,
	type Ctx,
	epochOf,
	eq,
	type PiRoamPrincipal,
	query,
	reportError,
	type SessionId,
	type StoreSelf,
	sleep,
	type Tx,
	until,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import type { SessionSummary } from "@earendil-works/pi-roam/v1/sessions";
import { type OwnLook, OwnLooks } from "./contract.server.ts";
import { AUTOMATIONS_MAX, type AutomationId, type News, type Problem, type ScheduleId } from "./contract.ts";
import { toJudge, type Verdict, verdictIn } from "./judge.ts";
import { type Looked, ownAnswerIn, runScript } from "./look.ts";
import { Judging } from "./own.ts";
import { lastOf, type RunRow, Runs } from "./runs.ts";
import type { Schedule } from "./schedule.ts";
import { resting } from "./store-rows.ts";
import { Cards, Rows } from "./store-tables.ts";

export type Root = Ctx<PiRoamPrincipal>;

/** So many scripts run at once; the others wait for them. */
const AT_ONCE = 2;
/** How often a model that gives no answer is asked for a verdict, and how long after the first time, in ms. */
const JUDGED = 2;
const JUDGED_AGAIN = 5_000;
/** How long a look waits for its plugin's code after a start or a reload, and for its new code after a failure, in ms. */
const PLUGIN_WAIT = 60_000;
const RELOAD_WAIT = 30_000;

export function storeOf(self: StoreSelf<PiRoamPrincipal>) {
	const rows = self.table(Rows);
	const runs = self.table(Runs);
	const cards = self.table(Cards);
	const things = self.get(Things, {});
	const runtime = self.registry(ServerRuntime);

	let moved = Promise.withResolvers<void>();
	/** Wakes the loop: what it waits for may have changed. */
	const wake = () => {
		moved.resolve();
		moved = Promise.withResolvers();
	};
	/** Settles at the next `wake`. */
	const nextMove = () => moved.promise;
	const byKey = (key: string) => query(Rows).where((row) => eq(row.key, key));
	const inList = (list: ScheduleId) => query(Rows).where((row) => eq(row.list, list));
	const byNext = query(Rows).orderBy((row) => row.nextAt);
	const firstOf = async (tx: Tx, key: string) => (await tx.page(rows, byKey(key), 1)).items[0];

	/** The newest answer's time of each of `sessions`; one that is archived or gone is left out. */
	const answersOf = async (sessions: readonly SessionId[], ctx: Context) => {
		const facts = await things.factsOf({ rows: [...new Set(sessions)] }, ctx);
		return new Map(
			facts.map(({ row, summary }) => [
				row as string,
				// The sessions plugin's own summary, which the wire carries as `unknown()`.
				(summary as SessionSummary | null)?.answeredAt ?? epochOf(0),
			]),
		);
	};
	const seenOf = async (schedule: Schedule | undefined, ctx: Context) =>
		schedule?.kind === "answer"
			? ((await answersOf([schedule.session], ctx)).get(schedule.session) ?? epochOf(0))
			: epochOf(0);

	const pausedBy = (automation: AutomationId, problem: Problem, ctx: Context) =>
		self
			.tx(async (tx) => {
				if ((await tx.get(rows, { automation })) !== undefined)
					tx.update(rows, { automation }, { ...resting, state: "paused", problem });
			}, ctx)
			.then(wake);

	let scripts = 0;
	/** Does `act` once fewer than `AT_ONCE` others run a script: whether one may run is asked after the wait. */
	const inTurn = async <T>(ctx: Context, act: () => Promise<T>): Promise<T> => {
		while (scripts >= AT_ONCE) await sleep(200, ctx);
		scripts++;
		try {
			return await act();
		} finally {
			scripts--;
		}
	};
	/** Runs `script` in a folder named `name`, outside the Pi's own, as the test runs' (`../crew/runs.ts`). */
	const looked = (script: string, known: string, name: string, ctx: Context): Promise<Looked> => {
		const folder = join(runtime.value.home, ".local", "share", "ultimate-automations", name);
		return runScript(script, known, folder, ctx.abortSignal ?? new AbortController().signal);
	};
	const ownLooks = self.registry(OwnLooks);
	/** Until `plugin`'s look is not `was`, at most `ms`; `undefined`: it is off. */
	const ownLookOf = async (plugin: string, was: OwnLook["look"] | undefined, ms: number, ctx: Context) => {
		const now = ownLooks.value.get(plugin)?.value.look;
		if (now !== undefined && now !== was) return now;
		const wait = withAbortSignal(AbortSignal.timeout(ms), ctx);
		try {
			const lookOf = (looks: typeof ownLooks.value) => looks.get(plugin)?.value.look;
			return lookOf(await until(ownLooks, (looks) => (lookOf(looks) ?? was) !== was, wait));
		} catch (error) {
			ctx.abortSignal?.throwIfAborted();
			if (!wait.abortSignal?.aborted) throw error;
			return ownLooks.value.get(plugin)?.value.look;
		}
	};
	/** What plugin `name`'s own look of `key` answers; asked again of its new code where a reload cut it off. */
	const ownLooked = async (
		{ name, key }: { name: string; key: string },
		fire: number,
		ctx: Context,
	): Promise<Looked> => {
		for (let look = await ownLookOf(name, undefined, PLUGIN_WAIT, ctx); ; ) {
			if (look === undefined) return { ok: false, why: `the plugin ${name} is off`, signedOut: false };
			try {
				const answer = await runtime.value.host.root((root) => look!({ key, fire }, root), ctx);
				return ownAnswerIn(answer);
			} catch (error) {
				ctx.abortSignal?.throwIfAborted();
				const was = look;
				look = await ownLookOf(name, was, RELOAD_WAIT, ctx);
				if (look !== was) continue;
				const why = error instanceof Error ? error.message : String(error);
				return { ok: false, why: why || "it failed", signedOut: false };
			}
		}
	};
	/** What the model of `session` says of `news`; it counts where there is none, or no usable answer. */
	const judged = async (
		{ session, question, news }: { session: SessionId; question: string; news: readonly News[] },
		ctx: Context,
	): Promise<Verdict> => {
		const written = toJudge(news);
		if (written === undefined) return { outcome: "passed", line: "There was too much news at once for the model." };
		for (let tries = 1; ; tries++) {
			let why = "The session could not be reached.";
			try {
				const said = await runtime.value.host.root(
					async (root) => (await root.get(Judging, { session })).judge({ question, news: written }, root),
					ctx,
				);
				if ("said" in said) return verdictIn(said.said);
				why = said.why.replace(/^[\w ]+: (?=[A-Z])/, "");
			} catch (error) {
				if (ctx.abortSignal?.aborted) throw error;
				reportError("automations: having news judged", error, ctx);
			}
			if (tries >= JUDGED) return { outcome: "passed", line: why };
			await sleep(JUDGED_AGAIN, ctx);
		}
	};

	/** In `tx`: `set` on a run, and in the list if it is the newest. */
	const changeRun = async (tx: Tx, automation: AutomationId, run: number, set: Partial<RunRow>) => {
		const kept = await tx.get(runs, { automation, run });
		const row = await tx.get(rows, { automation });
		if (kept === undefined || row === undefined) return;
		tx.update(runs, { automation, run }, set);
		const now = lastOf({ ...kept, ...set });
		const last = {
			...(row.last?.run === run ? { last: now } : {}),
			...(row.lastNews?.run === run ? { lastNews: now } : {}),
		};
		tx.update(rows, { automation }, { ...last, changes: row.changes + 1 });
	};

	/** In `tx`: deletes the automations of `which`, and their runs. */
	const dropWith = async (tx: Tx, which: ReturnType<typeof inList>) => {
		const gone: AutomationId[] = [];
		for await (const { automation } of tx.rows(rows, which)) gone.push(automation);
		for (const automation of gone) {
			tx.delete(rows, { automation });
			tx.deleteWhere(runs, (row) => eq(row.automation, automation));
		}
	};
	/** Session `session` was deleted: its automations go, and those waiting for its answer pause. */
	const forget = (session: SessionId, ctx: Context) =>
		self
			.tx(async (tx) => {
				await dropWith(
					tx,
					query(Rows).where((row) => eq(row.session, session)),
				);
				tx.updateWhere(rows, (row) => and(eq(row.watched, session), eq(row.waiting, 1)), {
					...resting,
					state: "paused",
					problem: "watched",
				});
			}, ctx)
			.then(wake);
	/** How many more `list` takes, before anything `tx` itself writes. */
	const roomIn = async (tx: Tx, list: ScheduleId) =>
		AUTOMATIONS_MAX - (await tx.page(rows, inList(list), AUTOMATIONS_MAX)).items.length;
	/** Puts `session`'s automations in `list`, the one of the project it is in now, while there is room. */
	const rehome = (session: SessionId, list: ScheduleId, ctx: Context) =>
		self.tx(async (tx) => {
			const moved: AutomationId[] = [];
			for await (const row of tx.rows(
				rows,
				query(Rows).where((row) => eq(row.session, session)),
			))
				if (row.list !== list) moved.push(row.automation);
			if (moved.length === 0) return;
			for (const automation of moved.slice(0, await roomIn(tx, list))) tx.update(rows, { automation }, { list });
		}, ctx);

	return {
		self,
		rows,
		runs,
		cards,
		things,
		runtime,
		wake,
		nextMove,
		inList,
		byNext,
		firstOf,
		answersOf,
		seenOf,
		pausedBy,
		inTurn,
		looked,
		ownLooked,
		judged,
		changeRun,
		dropWith,
		forget,
		roomIn,
		rehome,
	};
}
export type Store = ReturnType<typeof storeOf>;
