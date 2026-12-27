// The plugin's store: every automation, the one loop that waits for the next one due, and the persisted job that
// delivers a fire. Server code of this plugin only: it checks no caller.
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
	and,
	arr,
	bool,
	type ColumnsOf,
	type Context,
	type Ctx,
	EpochMs,
	epochNow,
	epochOf,
	eq,
	evolveTable,
	type FacetHost,
	int,
	type JobHandle,
	json,
	lit,
	method,
	nul,
	obj,
	opt,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	type RequestId,
	type RowOf,
	reportError,
	SessionId,
	type Static,
	sleep,
	str,
	type Tx,
	union,
	uuidv7,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import type { SessionSummary } from "@earendil-works/pi-roam/v1/sessions";
import { deliver, send, untilDone } from "../shared/deliver.ts";
import { unlessEnded } from "../shared/errors.ts";
import { bySelfAt, NUDGE_TEXT, tooLateAt } from "./by-self.ts";
import { type Answered, askedFor, askPerson, type Card } from "./cards.ts";
import {
	Attempt,
	AUTOMATIONS_MAX,
	Automation,
	AutomationId,
	By,
	ByV1,
	Fullness,
	FullnessV1,
	Last,
	LookInput,
	Name,
	News,
	NewsTo,
	Problem,
	Run,
	ScheduleId,
	SignIn,
	type State,
	Text,
} from "./contract.ts";
import { deliver as deliverFire, firedOf, newsOf, standing } from "./delivery.ts";
import { toJudge, type Verdict, verdictIn } from "./judge.ts";
import { type Looked, runScript } from "./look.ts";
import { BySelf, Judging } from "./own.ts";
import { automationsPlugin } from "./plugin.ts";
import { Report } from "./report.ts";
import { mayLook, mayWrite, peopleOf, personOf, stillMay } from "./rights.ts";
import { keepRun, lastOf, type RunRow, Runs, runOf, runsOf } from "./runs.ts";
import { nextOf, REARM, Schedule, ScheduleError, ScheduleV1 } from "./schedule.ts";

/** An index column is never optional: the last instant there is, and no session. */
const NEVER = epochOf(8_640_000_000_000_000);
const NONE = "" as SessionId;

/** The loop looks at the clock this often: a timer stands still while the machine sleeps. */
const LONGEST_SLEEP = 30_000;
/** While somebody types or an agent works, whether it may compact by itself is looked at again this often. */
const BY_SELF_SLEEP = 10_000;
/** Somebody types until this long after their last key. */
const TYPING_MS = 60_000;
/** So many scripts run at once; the others wait for them. */
const AT_ONCE = 2;
/** How often a model that gives no answer is asked for a verdict, and how long after the first time, in ms. */
const JUDGED = 2;
const JUDGED_AGAIN = 5_000;
/** So many failed looks in a row are told to a person. */
const FAILED = 4;
/** After so long without news people are asked whether it is still needed, and after so long without an answer it pauses, in ms. */
const DAY = 24 * 3_600_000;
const QUIET = 30 * DAY;
const PATIENCE = 14 * DAY;
/** The runs one page has. */
const PAGE = 30;
/** And this often at the sessions somebody waits for: a read of the server's memory. */
const ANSWER_SLEEP = 2_000;

export const RowsV1 = automationsPlugin.table("automations", {
	version: 1,
	columns: {
		automation: AutomationId,
		list: ScheduleId,
		/** What makes it the same one when it is made again: a tool call, or a plugin's own key. */
		key: str(),
		session: SessionId,
		sessionName: str(),
		name: str(),
		text: str(),
		schedule: json(ScheduleV1, { version: 1 }),
		state: str<State>(),
		problem: str<Problem>(),
		/** `NEVER` while no clock says it. A bar's: when @ultimate compacts by itself. */
		nextAt: EpochMs,
		/** The session whose answer it waits for, and its newest answer's time when it began to; else `NONE`. */
		watched: SessionId,
		waiting: int(),
		seen: EpochMs,
		/** Its fires so far: a fire's number is part of its message's request id. */
		fires: int(),
		/** The newest fire a pause called off: up to it, none is sent any more. */
		calledOff: int(),
		/** 0 before the first. */
		sentAt: EpochMs,
		madeBy: json(ByV1, { version: 1 }),
		setBy: json(ByV1, { version: 1 }),
		madeAt: EpochMs,
	},
	key: ["automation"],
	indexes: {
		by_list: ["list", "automation"],
		by_key: ["key", "automation"],
		by_session: ["session", "automation"],
		by_watched: ["watched", "automation"],
		by_waiting: ["waiting", "automation"],
		by_next: ["nextAt", "automation"],
	},
});
/** Version 2: those that watch how full their session's context is, and the one that shows a bar instead of sending. */
export const RowsV2 = evolveTable(RowsV1, (t) =>
	t
		.json("schedule", json(Schedule, { version: 2, migrate: (old) => old as Schedule }))
		.add("bar", int({ default: 0 }))
		/** 1 while its hint shows. */
		.add("shown", int({ default: 0 }))
		/** 0 once its line was passed, until the context has fallen well below it. */
		.add("armed", int({ default: 1 }))
		/** What was measured last; `null`: nothing yet. */
		.add("fullness", opt(json(FullnessV1, { version: 1 }))),
);
/** Version 3: with what was measured, when the newest request was sent, from which the cache's hour counts. */
export const RowsV3 = evolveTable(RowsV2, (t) =>
	t.json("fullness", json(Fullness, { version: 2, migrate: (old) => ({ ...(old as Fullness), askedAt: null }) })),
);
const LOOK = { script: str(), rule: str(), question: union([str(), nul()]) };
/** A look as version 4 stored it: never to be changed. */
const StoredLookV1 = obj(LOOK);
/** A look as it is stored: without the bounds the wire has. */
const StoredLook = obj({
	...LOOK,
	to: NewsTo,
	signIn: union([obj({ title: str(), why: str(), command: str() }), nul()]),
});
/** Version 4: those that look with a script before they send anything. */
export const RowsV4 = evolveTable(RowsV3, (t) =>
	t
		.add("look", opt(json(StoredLookV1, { version: 1 })))
		/** The newest fire whose news a pause called off. */
		.add("newsOff", int({ default: 0 }))
		/** What its script answered as seen, as JSON; empty: nothing yet. */
		.add("known", str({ default: "" }))
		/** Its newest run, in short. */
		.add("last", opt(json(Last, { version: 1 })))
		/** The newest that found something, in short. */
		.add("lastNews", opt(json(Last, { version: 1 })))
		/** How many looks failed since the last that didn't. */
		.add("failures", int({ default: 0 }))
		/** Counts whatever changes in its runs. */
		.add("changes", int({ default: 0 }))
		/** When news came last, or it was made or given another script. */
		.add("quietSince", int({ default: 0 }))
		/** When people were asked whether it is still needed; 0: not since there was news. */
		.add("neededAskedAt", int({ default: 0 })),
);
/** Version 5: those whose news goes to a person's Inbox. All there were before wake their agent. */
export const RowsV5 = evolveTable(RowsV4, (t) =>
	t
		.json(
			"look",
			json(StoredLook, {
				version: 2, // where news goes, and how to sign in again
				migrate: (old) => ({ ...(old as Static<typeof StoredLookV1>), to: "agent" as const, signIn: null }),
			}),
		)
		/** The fire whose failure a person was told of; below 0, it was a sign-in that is gone. 0: none since a look went well. */
		.add("told", int({ default: 0 })),
);
const behind = () => json(By, { version: 2, migrate: (old) => old as By }); // the others an agent acts for
/** Version 6: with everybody whose word stood behind the run that made or set it. */
export const Rows = evolveTable(RowsV5, (t) => t.json("madeBy", behind()).json("setBy", behind()));
type Row = RowOf<ColumnsOf<typeof Rows>>;
type Root = Ctx<PiRoamPrincipal>;

/** The cards under way: the request of each, so that one is found again after a crash. */
export const Cards = automationsPlugin.table("cards", {
	version: 1,
	columns: { call: str(), /** Empty while it is being raised. */ request: str<RequestId | "">() },
	key: ["call"],
});

const DeliverJob = automationsPlugin.job("deliver", {
	version: 1,
	args: obj({ automation: AutomationId, fire: int({ min: 1 }) }),
	result: obj({}),
	persist: { resume: "rerun" },
});

type Fire = { automation: AutomationId; fire: number };
/** What a look of version 1 ended as, in this version's words. */
type LookedV1 =
	| { kind: "over" }
	| { kind: "stopped"; problem: Problem }
	| { kind: "failed"; at: EpochMs; ms: number; why: string }
	| { kind: "looked"; at: EpochMs; ms: number; known: string; news: News[]; more: number };
function lookedV1(old: LookedV1) {
	if (old.kind === "failed") return { ...old, signedOut: false };
	return old.kind === "looked" ? { ...old, over: "" } : old;
}

/** One look: runs the script, and with its end stores what it has seen, the run, and the order to pass news on. */
const LookJob = automationsPlugin.job("look", {
	version: 2, // signed out, and that what it watches is over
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
		}),
	]),
	accepts: { 1: { args: (old: Fire) => old, result: lookedV1 } },
	persist: { resume: "rerun" },
});

/** Shows a person a card in their Inbox, and does what they answer. */
const CardJob = automationsPlugin.job("card", {
	version: 1,
	/** `mark`: which of its kind it is, as the automation's row has it. */
	args: obj({ call: str(), mark: int(), signIn: union([SignIn, nul()]), report: Report }),
	result: obj({}),
	persist: { resume: "rerun" },
});

/** With what was asked and wanted when they were found: another script may have come since, and the run be dropped. */
const Found = obj({
	automation: AutomationId,
	run: int(),
	fire: int(),
	text: str(),
	question: union([str(), nul()]),
	news: arr(News),
	more: int(),
});
type Found = Static<typeof Found>;

/** Has a run's news judged where that is asked for, and sends them if they count. */
const NewsJob = automationsPlugin.job("news", {
	version: 1,
	args: Found,
	result: obj({}),
	persist: { resume: "rerun" },
});

/** Sends what a person chose on a bar, as their message. */
const PressJob = automationsPlugin.job("press", {
	version: 1,
	args: obj({ session: SessionId, id: str(), text: str(), person: PersonId, name: str() }),
	result: obj({}),
	persist: { resume: "rerun" },
});

/** Has @ultimate look back and compact by itself, for its newest request of `askedAt`. */
const BySelfJob = automationsPlugin.job("by-self", {
	version: 1,
	args: obj({ automation: AutomationId, askedAt: EpochMs }),
	result: obj({}),
	persist: { resume: "rerun" },
});

const ID = { automation: AutomationId };
const One = obj(ID);
const OrNone = union([Automation, nul()]);
const MADE = {
	list: ScheduleId,
	key: str(),
	session: SessionId,
	sessionName: str(),
	name: Name,
	text: Text,
	schedule: Schedule,
	look: opt(LookInput),
	by: By,
};
const Made = obj(MADE);
type Made = Static<typeof Made>;
/** An automation with the list it is in. */
const Listed = obj({ list: ScheduleId, automation: Automation });
type Listed = Static<typeof Listed>;

/** A bar that is shown. */
const BarRow = obj({ automation: AutomationId, fullness: Fullness, bySelfAt: union([EpochMs, nul()]) });

export const AutomationsStore = automationsPlugin.local("store", {
	version: 5, // the others an agent acts for
	params: {},
	members: {
		automations: queries(Automation, { ofList: obj({ list: ScheduleId }) }),
		bars: queries(BarRow, { of: obj({ session: SessionId }) }),
		/** Those that send something and are on or paused by themselves, of every list, the next first; at most `limit`. */
		everywhere: method(obj({ limit: int({ min: 1 }) }), arr(Automation)),
		one: method(One, union([Listed, nul()])),
		byKey: method(obj({ key: str() }), union([Listed, nul()])),
		/** The one of this key, made if there is none; `null` when its list is full. */
		make: method(Made, OrNone),
		/** Makes the one of this key, or brings it in line (`Automations.ensure`); `null` when its list is full. */
		ensure: method(obj({ ...MADE, bar: opt(bool()), paused: opt(bool()) }), OrNone),
		/** Changes what is given; `by` is who it runs for from now on. `null`: gone. */
		update: method(
			obj({
				...ID,
				name: opt(Name),
				text: opt(Text),
				schedule: opt(Schedule),
				/** `null`: from now on it only sends its text. A new script looks at once. */
				look: opt(union([LookInput, nul()])),
				startOver: opt(bool()),
				by: By,
			}),
			OrNone,
		),
		runs: method(obj({ ...ID, before: opt(int()) }), obj({ runs: arr(Run), more: bool() })),
		/** Empty: it has none. */
		script: method(One, str()),
		/** Runs a script of `by` once for `session`, keeping nothing; `null`: they may not. */
		attempt: method(obj({ session: SessionId, look: LookInput, seen: str(), by: By }), union([Attempt, nul()])),
		pause: method(One, OrNone),
		/** One that is done stays so. */
		resume: method(obj({ ...ID, by: By }), OrNone),
		/** Fires it now, beside its schedule. */
		run: method(One, OrNone),
		remove: method(One),
		/** How full the context of `session` is now: fires what watches it, or shows its bar. */
		measured: method(obj({ session: SessionId, fullness: Fullness })),
		/** Takes a bar away, and sends `text` as the person's message if there is one; nothing if it is gone already. */
		press: method(obj({ ...ID, person: PersonId, name: str(), text: union([str(), nul()]) })),
		/** Somebody types in `session` right now. */
		typing: method(obj({ session: SessionId })),
		/** A session was deleted: its automations go, and those waiting for its answer pause. */
		forget: method(obj({ session: SessionId })),
		/** A session may have moved: its automations belong in `list` now. */
		rehome: method(obj({ session: SessionId, list: ScheduleId })),
		empty: method(obj({ list: ScheduleId })),
	},
});

export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(AutomationsStore, (_params, self) => {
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
		const byKey = (key: string) => query(Rows).where((row) => eq(row.key, key));
		const inList = (list: ScheduleId) => query(Rows).where((row) => eq(row.list, list));
		const waiting = query(Rows).where((row) => eq(row.waiting, 1));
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

		/** The columns of `schedule` waiting from `now` on. */
		const armed = (schedule: Schedule, now: number, seen: EpochMs) => ({
			state: "on" as const,
			problem: "none" as const,
			nextAt: nextOf(schedule, now) ?? NEVER,
			watched: schedule.kind === "answer" ? schedule.session : NONE,
			waiting: schedule.kind === "answer" ? 1 : 0,
			seen,
			armed: 1,
		});
		const resting = { nextAt: NEVER, waiting: 0, shown: 0 } as const;

		const jobs: JobHandle<{ automation: AutomationId; fire: number }, unknown, undefined> = self.job(DeliverJob, {
			run: async ({ automation, fire }, ctx) => {
				await deliverFire(
					{ automation },
					{
						get: (at) =>
							self.tx(async (tx) => {
								const row = await tx.get(rows, { automation });
								// One that was given a script meanwhile sends only news.
								if (row === undefined || row.look !== undefined || fire <= row.calledOff) return undefined;
								return automationOf(row);
							}, at),
						gone: (session, at) => forget(session, at),
						settled: rehome,
						sent: (at) =>
							self.tx(async (tx) => {
								if ((await tx.get(rows, { automation })) !== undefined)
									tx.update(rows, { automation }, { sentAt: epochNow() });
							}, at),
						paused: (problem, at) => pausedBy(automation, problem, at),
					},
					(found) => firedOf(found, fire),
					runtime.value.host,
					ctx,
				);
				return {};
			},
			finish: async (outcome, tx) => {
				const { automation, fire } = outcome.args;
				// Cut off by crashes, which say nothing about the message: it still has to arrive, under its own number.
				if (outcome.kind === "failed") return void tx.start(jobs, { automation, fire }, { key: automation });
				// Fired again meanwhile: those fires are one message.
				const row = await tx.get(rows, { automation });
				if (row !== undefined && row.look === undefined && row.fires > fire)
					tx.start(jobs, { automation, fire: row.fires }, { key: automation });
			},
		});
		/** In `tx`: one more fire of `row`, with `set` in the same commit. One delivery or look at a time per automation. */
		const fire = (tx: Tx, { automation, fires, look }: Row, set: Partial<Row>) => {
			tx.update(rows, { automation }, { ...set, fires: fires + 1 });
			const looks = (Object.hasOwn(set, "look") ? set.look : look) !== undefined;
			tx.start(looks ? lookJobs : jobs, { automation, fire: fires + 1 }, { key: automation });
		};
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
		/** What the model of `session` says of `news`; it counts where there is none, or no usable answer. */
		const judged = async (
			{ session, question, news }: { session: SessionId; question: string; news: readonly News[] },
			ctx: Context,
		): Promise<Verdict> => {
			const written = toJudge(news);
			if (written === undefined)
				return { outcome: "passed", line: "There was too much news at once for the model." };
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

		const callOf = (automation: AutomationId, kind: Report["kind"], mark: number) => `${automation}:${kind}:${mark}`;
		/** In `tx`: has a person told `kind` of `row`; `mark` tells it from others of its kind. */
		const tell = (tx: Tx, row: Row, kind: Report["kind"], mark: number, says: Partial<Report>) => {
			const { automation, session, name, look } = row;
			const call = callOf(automation, kind, mark);
			const none = { run: 0, line: "", judged: false, news: [], more: 0, over: "", count: 0, pausesAt: null };
			const report = { session, automation, name, rule: look?.rule ?? "", kind, ...none, ...says };
			const signIn = kind === "signedOut" ? (look?.signIn ?? null) : null;
			if (report.run > 0) tx.update(runs, { automation, run: report.run }, { card: call });
			tx.start(cardJobs, { call, mark, signIn, report }, { key: call });
		};
		/** In `tx`, `row` found nothing for anybody at `at`: asks whether it is still needed, or pauses it unanswered. */
		const quiet = (tx: Tx, row: Row, at: EpochMs): Partial<Row> => {
			if (row.state !== "on") return {};
			if (row.neededAskedAt > 0)
				return at - row.neededAskedAt < PATIENCE ? {} : { ...resting, state: "paused", problem: "unneeded" };
			if (at - row.quietSince < QUIET) return {};
			const count = Math.floor((at - row.quietSince) / DAY);
			tell(tx, row, "needed", at, { count, pausesAt: epochOf(at + PATIENCE) });
			return { neededAskedAt: at };
		};
		/** In `tx`, it is known what the news of run `kept` are: a card if they count and go to a person, or if it is over. */
		const settled = (tx: Tx, row: Row, kept: RunRow, isOff = false): Partial<Row> => {
			const { run, outcome, line, news, more, over, lastAt } = kept;
			const counts = outcome === "relevant" || outcome === "passed";
			if (counts && !isOff && row.look?.to === "inbox")
				tell(tx, row, "news", run, { run, line, judged: outcome === "relevant", news, more, over });
			else if (over !== "") tell(tx, row, "over", run, { run, over });
			return counts ? { quietSince: lastAt, neededAskedAt: 0 } : quiet(tx, row, lastAt);
		};

		const lookJobs: JobHandle<{ automation: AutomationId; fire: number }, unknown, undefined> = self.job(LookJob, {
			run: ({ automation, fire }, ctx) =>
				inTurn(ctx, async () => {
					const row = await self.tx((tx) => tx.get(rows, { automation }), ctx);
					if (row?.look === undefined || fire <= row.calledOff) return { kind: "over" as const };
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
						if (problem === "none" && !(await mayLook(row.setBy, row.session, ctx))) problem = "machine";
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
					const now = await looked(row.look.script, row.known, automation, ctx);
					if (!now.ok) return { ...ended(now.why), signedOut: now.signedOut };
					const { seen: known, news, more, over } = now;
					return { kind: "looked" as const, at, ms: epochNow() - at, known, news, more, over };
				}),
			finish: async (outcome, tx) => {
				wake();
				const { automation, fire } = outcome.args;
				const row = await tx.get(rows, { automation });
				if (row?.look === undefined) return;
				// Fired again meanwhile: those looks are one.
				if (row.fires > fire) tx.start(lookJobs, { automation, fire: row.fires }, { key: automation });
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
					// A sign-in that is gone is something to do: it is told also where the failures were already.
					const isTold = signedOut ? row.told < 0 : row.told !== 0 || failures < FAILED;
					if (!isTold && row.state !== "paused") {
						set.told = signedOut ? -fire : fire;
						const says = { run: kept.run, line, count: failures };
						tell(tx, row, signedOut ? "signedOut" : "failed", set.told, says);
					}
					return void tx.update(rows, { automation }, set);
				}
				const { known, news, more } = result;
				const { question, to } = row.look;
				const isNew = news.length > 0;
				const ended = isNew ? (question === null ? "passed" : "judging") : "nothing";
				// One that is paused or ended already has nothing to end; one that looks a single time is done as it fires.
				const over = row.state === "on" || row.schedule.kind === "once" ? result.over : "";
				const kept = await keepRun(tx, runs, automation, { outcome: ended, line: "", news, more, over, at, ms });
				const last = { last: lastOf(kept), ...(isNew ? { lastNews: lastOf(kept) } : {}) };
				const then = over === "" ? row : { ...row, ...resting, state: "done" as const };
				const set: Partial<Row> = { known, failures: 0, told: 0, changes, ...last };
				if (over !== "") Object.assign(set, resting, { state: "done", calledOff: row.fires });
				if (ended !== "judging") Object.assign(set, settled(tx, then, kept));
				tx.update(rows, { automation }, set);
				if (isNew && (question !== null || to === "agent"))
					tx.start(newsJobs, { automation, run: kept.run, fire, text: row.text, question, news, more });
			},
		});

		/** Gives the agent of `automation`'s session the news of `run`, while `get` finds the automation. */
		const sendNews = (
			automation: AutomationId,
			run: number,
			get: (ctx: Context) => Promise<Row | undefined>,
			says: (now: Automation) => Omit<Parameters<typeof newsOf>[1], "run">,
			ctx: Root,
		) =>
			deliverFire(
				{ automation },
				{
					get: async (at) => {
						const row = await get(at);
						return row && automationOf(row);
					},
					gone: (session, at) => forget(session, at),
					settled: rehome,
					sent: (at) =>
						self.tx(async (tx) => {
							const sentAt = epochNow();
							if ((await tx.get(rows, { automation })) === undefined) return;
							tx.update(rows, { automation }, { sentAt });
							await changeRun(tx, automation, run, { sentAt });
						}, at),
					paused: (problem, at) => pausedBy(automation, problem, at),
				},
				(now) => newsOf(now, { run, ...says(now) }),
				runtime.value.host,
				ctx,
			);
		const passOn = async ({ automation, run, fire, text, question, news, more }: Found, ctx: Root): Promise<void> => {
			const read = (at: Context) =>
				self.tx(async (tx) => {
					const row = await tx.get(rows, { automation });
					const kept = await tx.get(runs, { automation, run });
					// Paused since, though resumed again: the news stays in the list.
					return row === undefined || fire <= row.newsOff ? undefined : { row, kept };
				}, at);
			const found = await read(ctx);
			if (found === undefined) return;
			let { outcome, line } = found.kept ?? { outcome: "judging" as const, line: "" };
			if (outcome === "judging") {
				const { session } = found.row;
				({ outcome, line } =
					question === null
						? { outcome: "passed" as const, line: "" }
						: await judged({ session, question, news }, ctx));
				const now = { outcome, line };
				await self.tx(async (tx) => {
					await changeRun(tx, automation, run, now);
					const row = await tx.get(rows, { automation });
					const kept = await tx.get(runs, { automation, run });
					if (row === undefined || kept === undefined) return;
					const set = settled(tx, row, { ...kept, ...now }, fire <= row.newsOff);
					if (Object.keys(set).length > 0) tx.update(rows, { automation }, set);
				}, ctx);
				// A card that asks whether it is still needed may not be wanted any more.
				wake();
			}
			if (outcome !== "relevant" && outcome !== "passed") return;
			const kept = (await read(ctx))?.kept ?? found.kept;
			// Where it goes was settled as it was known what it is. A card that only says that it ended holds no news.
			if (kept?.card === callOf(automation, "news", run)) return;
			const over = kept?.over ?? "";
			const says = { text, news, more, line, judged: outcome === "relevant", over };
			await sendNews(
				automation,
				run,
				async (at) => (await read(at))?.row,
				() => says,
				ctx,
			);
		};
		const newsJobs: JobHandle<Found, unknown, undefined> = self.job(NewsJob, {
			run: async (args, ctx) => {
				await untilDone(
					`automations: the news of ${args.automation}`,
					() => passOn(args, ctx).then(() => true),
					ctx,
				);
				return {};
			},
			finish: (outcome, tx) => {
				// Cut off by crashes, which say nothing about the news: they still have to arrive.
				if (outcome.kind === "failed") tx.start(newsJobs, outcome.args);
			},
		});

		/** Whether card `mark` of `kind` still says something about `row`. */
		const isWanted = ({ kind }: Report, mark: number, row: Row): boolean => {
			if (row.problem === "right") return false;
			if (kind === "needed") return row.state === "on" && row.neededAskedAt === mark;
			if (kind === "failed" || kind === "signedOut") return row.state !== "paused" && row.told === mark;
			return true;
		};
		/** Does what `answered` asks for; safe to repeat. */
		const act = async ({ call, report }: Card, mark: number, answered: Answered, ctx: Root): Promise<void> => {
			const { automation, session, run, kind } = report;
			const { person, name } = answered;
			const { act } = answered.reply;
			const { host } = runtime.value;
			const change = (set: (tx: Tx, row: Row) => Partial<Row> | undefined) => changed(automation, ctx, set);
			// Whatever they ran or say, it looks itself whether it is signed in now.
			if (kind === "signedOut" && act === undefined)
				return void (await change((tx, row) => {
					if (isWanted(report, mark, row)) fire(tx, row, { told: 0 });
					return undefined;
				}));
			if (act === "keep" || act === "end")
				return void (await change((_tx, row) => {
					if (!isWanted(report, mark, row)) return undefined;
					if (act === "keep") return { quietSince: epochNow(), neededAskedAt: 0 };
					return { ...resting, state: "done", calledOff: row.fires, newsOff: row.fires };
				}));
			if (act === "less" || act === "repair") {
				// In their own name, so without a word of what others wrote.
				const message = { session, id: `${call}:${act}`, text: askedFor(answered, report) };
				const by = { kind: "person", person, name } as const;
				return deliver(message, by, ctx, async (one, at) => {
					// Asked at each try: it may wait for long.
					if (await mayWrite(host, by, session, at)) await send(one, by, at);
				});
			}
			if (act !== "hand") return;
			const { news, more, line, judged, over } = report;
			const get = (at: Context) => self.tx((tx) => tx.get(rows, { automation }), at);
			const says = { news, more, line, judged, over, by: name };
			await sendNews(automation, run, get, (now) => ({ text: now.text, ...says }), ctx);
		};
		const cardJobs: JobHandle<Card & { mark: number }, unknown, undefined> = self.job(CardJob, {
			run: async ({ mark, ...card }, ctx) => {
				const { call, report } = card;
				const { automation } = report;
				const show = async (root: Root) => {
					const answered = await askPerson(
						card,
						{
							look: (at) =>
								self.tx(async (tx) => {
									const row = await tx.get(rows, { automation });
									return row && { automation: automationOf(row), wanted: isWanted(report, mark, row) };
								}, at),
							changed: () => moved.promise,
							raised: async (at) => (await self.tx((tx) => tx.get(cards, { call }), at))?.request,
							keep: (request, at) => self.tx(async (tx) => void tx.put(cards, { call, request }), at),
							gone: (session, at) => forget(session, at),
							paused: (problem, at) => pausedBy(automation, problem, at),
						},
						runtime.value,
						root,
					);
					if (answered !== undefined) await act(card, mark, answered, root);
					return true;
				};
				await untilDone(`automations: the card ${call}`, () => runtime.value.host.root(show, ctx), ctx);
				return {};
			},
			finish: ({ kind, args }, tx) => {
				if (kind === "failed") tx.start(cardJobs, args, { key: args.call });
				else tx.delete(cards, { call: args.call });
			},
		});

		const presses = self.job(PressJob, {
			run: async ({ session, id, text, ...by }, ctx) => {
				await deliver({ session, id, text }, { kind: "person", ...by }, ctx);
				return {};
			},
			finish: (outcome, tx) => {
				if (outcome.kind === "failed") tx.start(presses, outcome.args);
			},
		});

		/** When somebody typed last, by session: nobody has to know that after a restart. */
		const typedAt = new Map<SessionId, number>();
		const bySelf = self.job(BySelfJob, {
			run: async ({ automation, askedAt }, ctx) => {
				const until = tooLateAt(askedAt);
				for (; epochNow() < until; await sleep(BY_SELF_SLEEP, ctx)) {
					// Pressed, dismissed, paused, measured anew: each calls it off.
					const row = await self.tx((tx) => tx.get(rows, { automation }), ctx);
					if (row?.shown !== 1 || row.fullness?.askedAt !== askedAt) break;
					const { session } = row;
					if (epochNow() - (typedAt.get(session) ?? 0) < TYPING_MS) continue;
					try {
						const [place] = await things.archivedOf({ workspaces: [session] }, ctx);
						if (place === undefined || place.archived) break;
						const id = `${automation}:self:${askedAt}`;
						const sent = await runtime.value.host.root(
							async (root) =>
								(await root.get(BySelf, { session })).send({ automation, id, askedAt, until }, root),
							ctx,
						);
						if (sent === "busy") continue;
						if (sent === "sent")
							await self.tx(async (tx) => {
								if ((await tx.get(rows, { automation })) !== undefined)
									tx.update(rows, { automation }, { shown: 0, nextAt: NEVER });
							}, ctx);
						break;
					} catch (error) {
						if (ctx.abortSignal?.aborted) throw error;
						reportError("automations: compacting by itself; tried again", error, ctx);
					}
				}
				return {};
			},
			finish: (outcome, tx) => {
				if (outcome.kind === "failed") tx.start(bySelf, outcome.args, { key: outcome.args.automation });
			},
		});

		/** Looks at how full the context of `row` was last, after its line or that changed. */
		const weigh = (tx: Tx, row: Row): void => {
			const { automation, schedule, state, fullness } = row;
			if (schedule.kind !== "context" || state !== "on" || fullness === undefined) return;
			const { tokens, window } = fullness;
			const nextAt = bySelfAt(fullness) ?? NEVER;
			// Just compacted: whatever is left, people are asked again only once it has grown.
			const percent = tokens === null ? 0 : (tokens / window) * 100;
			if (percent < schedule.above) {
				// A line near the bottom has less than that below it.
				const again = Math.max(schedule.above - REARM, schedule.above / 2);
				const armed = row.armed === 1 || percent < again ? 1 : 0;
				if (armed !== row.armed || row.shown === 1)
					tx.update(rows, { automation }, { armed, shown: 0, nextAt: NEVER });
			} else if (row.armed === 1) {
				if (row.bar === 1) tx.update(rows, { automation }, { armed: 0, shown: 1, nextAt, sentAt: epochNow() });
				else fire(tx, row, { armed: 0 });
			} else if (row.shown === 1) tx.update(rows, { automation }, { nextAt });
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

		/** Fires everything due and answers how long nothing can be. */
		const look = async (ctx: Context): Promise<number> => {
			const watched: Row[] = await self.tx(async (tx) => {
				const found: Row[] = [];
				for await (const row of tx.rows(rows, waiting)) found.push(row);
				return found;
			}, ctx);
			if (watched.length > 0) {
				const answers = await answersOf(
					watched.map((row) => row.watched),
					ctx,
				);
				const missing = [...new Set(watched.map((row) => row.watched))].filter((session) => !answers.has(session));
				if (missing.length > 0) {
					// Archived ones may come back; one that isn't named was deleted while this plugin was off.
					const known = (await things.archivedOf({ workspaces: missing }, ctx)).map(
						({ workspace }) => workspace as string,
					);
					for (const session of missing) if (!known.includes(session)) await forget(session, ctx);
				}
				for (const { automation, watched: session } of watched)
					await self.tx(async (tx) => {
						const row = await tx.get(rows, { automation });
						if (row?.waiting === 1 && row.watched === session && (answers.get(session) ?? 0) > row.seen)
							fire(tx, row, { ...resting, state: "done" });
					}, ctx);
			}
			for (;;) {
				const wait = await self.tx(async (tx) => {
					const [row] = (await tx.page(rows, byNext, 1)).items;
					if (row === undefined) return LONGEST_SLEEP;
					const now = epochNow();
					if (row.nextAt > now) return row.nextAt - now;
					if (row.bar === 1) {
						const { automation, fullness } = row;
						const askedAt = fullness?.askedAt ?? null;
						tx.update(rows, { automation }, { nextAt: NEVER });
						if (askedAt !== null) tx.start(bySelf, { automation, askedAt }, { key: automation });
						return 0;
					}
					// However many times it missed, this is one fire: the next time lies after now.
					fire(
						tx,
						row,
						row.schedule.kind === "once"
							? { ...resting, state: "done" }
							: following(row.schedule, now, row.nextAt),
					);
					return 0;
				}, ctx);
				if (wait > 0) return Math.min(wait, watched.length > 0 ? ANSWER_SLEEP : LONGEST_SLEEP);
			}
		};
		self.onLive(async (ctx) => {
			for (;;) {
				const { promise } = moved;
				let wait = LONGEST_SLEEP;
				try {
					wait = await look(ctx);
				} catch (error) {
					if (ctx.abortSignal?.aborted) return;
					reportError("automations: looking for what is due; tried again", error, ctx);
				}
				const { context, cancel } = withCancel(ctx);
				await Promise.race([sleep(wait, context).catch(unlessEnded(context)), promise]);
				cancel();
				if (ctx.abortSignal?.aborted) return;
			}
		});

		/** Runs `change` on the automation in one commit; `null` when it is gone. */
		const changed = async (
			automation: AutomationId,
			ctx: Context,
			change: (tx: Tx, row: Row) => Partial<Row> | undefined,
		): Promise<Automation | null> => {
			const now = await self.tx(async (tx) => {
				const row = await tx.get(rows, { automation });
				if (row === undefined) return null;
				const set = change(tx, row);
				if (set !== undefined) tx.update(rows, { automation }, set);
				const now = { ...row, ...set };
				if (set !== undefined) weigh(tx, now);
				return automationOf(now);
			}, ctx);
			wake();
			return now;
		};
		const newRow = ({ by, ...made }: Made, seen: EpochMs): Row => {
			const now = epochNow();
			return {
				...made,
				...armed(made.schedule, now, seen),
				automation: uuidv7() as string as AutomationId,
				bar: 0,
				shown: 0,
				fires: 0,
				calledOff: 0,
				sentAt: epochOf(0),
				madeBy: by,
				setBy: by,
				madeAt: now,
				known: "",
				newsOff: 0,
				changes: 0,
				failures: 0,
				quietSince: now,
				neededAskedAt: 0,
				told: 0,
			};
		};

		return {
			automations: self.queries(
				rows,
				{ map: automationOf },
				{ ofList: ({ list }: { list: ScheduleId }) => inList(list) },
			),
			bars: self.queries(
				rows,
				{
					map: ({ automation, fullness, nextAt }) => ({
						automation,
						fullness: fullness!,
						bySelfAt: nextAt === NEVER ? null : nextAt,
					}),
				},
				{
					of: ({ session }: { session: SessionId }) =>
						query(Rows).where((row) => and(eq(row.session, session), eq(row.shown, 1))),
				},
			),
			everywhere: ({ limit }, ctx) =>
				self.tx(async (tx) => {
					const all = (await tx.page(rows, byNext, limit)).items.map(automationOf);
					return all.filter(({ bar, state, problem }) => !bar && (state === "on" || problem !== "none"));
				}, ctx),
			one: ({ automation }, ctx) => self.tx(async (tx) => listed(await tx.get(rows, { automation })), ctx),
			byKey: ({ key }, ctx) => self.tx(async (tx) => listed(await firstOf(tx, key)), ctx),
			make: async (made, ctx) => {
				const seen = await seenOf(made.schedule, ctx);
				const row = await self.tx(async (tx) => {
					const known = await firstOf(tx, made.key);
					if (known !== undefined) return known;
					if ((await roomIn(tx, made.list)) === 0) return null;
					const fresh = newRow(made, seen);
					tx.put(rows, fresh);
					// What there is now is what the next look is compared with.
					if (fresh.look !== undefined) fire(tx, fresh, {});
					return fresh;
				}, ctx);
				wake();
				return row === null ? null : automationOf(row);
			},
			ensure: async ({ paused, bar = false, ...made }, ctx) => {
				const seen = await seenOf(made.schedule, ctx);
				const row = await self.tx(async (tx) => {
					const known = await firstOf(tx, made.key);
					if (known === undefined) {
						if ((await roomIn(tx, made.list)) === 0) return null;
						const fresh = { ...newRow(made, seen), bar: bar ? 1 : 0 };
						const row: Row = paused === true ? { ...fresh, ...resting, state: "paused" } : fresh;
						tx.put(rows, row);
						return row;
					}
					if (known.list !== made.list && (await roomIn(tx, made.list)) === 0) return null;
					const { by, ...fields } = made;
					const again = !isDeepStrictEqual(known.schedule, made.schedule);
					const rest = paused === true || (paused === undefined && known.state === "paused");
					const wakes = again ? !rest : paused === false && known.state === "paused";
					const set: Partial<Row> = {
						...fields,
						bar: bar ? 1 : 0,
						setBy: by,
						...(wakes ? armed(made.schedule, epochNow(), seen) : {}),
						...(rest && (again || known.state === "on") ? { ...resting, state: "paused" as const } : {}),
						...(rest && known.state === "on" ? { calledOff: known.fires } : {}),
					};
					const now: Row = { ...known, ...set };
					if (!isDeepStrictEqual(known, now)) tx.update(rows, { automation: known.automation }, set);
					return now;
				}, ctx);
				wake();
				return row === null ? null : automationOf(row);
			},
			update: async ({ automation, by, schedule, look, startOver = false, ...texts }, ctx) => {
				const seen = await seenOf(schedule, ctx);
				// Somebody cared for it now.
				const watched = { quietSince: epochNow(), neededAskedAt: 0 };
				await changed(automation, ctx, (tx, row) => {
					const set: Partial<Row> = {
						...texts,
						setBy: by,
						...takenOver(row, by),
						...(schedule === undefined ? {} : { schedule }),
						// A paused one stays paused, one that is done goes on.
						...(schedule === undefined || row.state === "paused" ? {} : armed(schedule, epochNow(), seen)),
						...(startOver || look === null ? { known: "" } : {}),
						...watched,
						// Whom it runs for now hears of what is wrong with it.
						...(personOf(row.setBy) === personOf(by) ? {} : { told: 0 }),
					};
					if (look === undefined && !(startOver && row.look !== undefined)) return set;
					if (look !== undefined) set.look = look ?? undefined;
					Object.assign(set, { failures: 0, told: 0 });
					// One under way counts no more; the new one looks at once.
					const now = { ...row, ...set, calledOff: row.fires };
					// Nor does news a model still reads: nobody could say any more where it was to go.
					if (look === null) return { ...set, calledOff: row.fires, newsOff: row.fires };
					if (now.state !== "on") return { ...set, calledOff: row.fires };
					fire(tx, now, { ...set, calledOff: row.fires });
					return undefined;
				});
				return (await self.tx(async (tx) => listed(await tx.get(rows, { automation })), ctx))?.automation ?? null;
			},
			pause: ({ automation }, ctx) =>
				changed(automation, ctx, (_tx, row) => ({
					calledOff: row.fires,
					newsOff: row.fires,
					...(row.state === "on" ? { ...resting, state: "paused" } : {}),
				})),
			resume: async ({ automation, by }, ctx) => {
				const found = await self.tx((tx) => tx.get(rows, { automation }), ctx);
				const seen = await seenOf(found?.schedule, ctx);
				return changed(automation, ctx, (_tx, row) =>
					row.state === "paused"
						? {
								...armed(row.schedule, epochNow(), seen),
								setBy: by,
								...takenOver(row, by),
								...{ quietSince: epochNow(), neededAskedAt: 0, failures: 0, told: 0 },
							}
						: undefined,
				);
			},
			run: ({ automation }, ctx) =>
				changed(automation, ctx, (tx, row) => {
					fire(tx, row, {});
					return undefined;
				}),
			remove: async ({ automation }, ctx) => {
				await self.tx(async (tx) => {
					tx.delete(rows, { automation });
					tx.deleteWhere(runs, (row) => eq(row.automation, automation));
				}, ctx);
				wake();
				return null;
			},
			runs: ({ automation, before }, ctx) =>
				self.tx(async (tx) => {
					const { items, next } = await tx.page(runs, runsOf(automation, before), PAGE);
					return { runs: items.map(runOf), more: next !== undefined };
				}, ctx),
			script: async ({ automation }, ctx) =>
				(await self.tx((tx) => tx.get(rows, { automation }), ctx))?.look?.script ?? "",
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
			measured: async ({ session, fullness }, ctx) => {
				await self.tx(async (tx) => {
					const watching: Row[] = [];
					for await (const row of tx.rows(
						rows,
						query(Rows).where((row) => eq(row.session, session)),
					))
						if (row.schedule.kind === "context") watching.push(row);
					for (const row of watching) {
						tx.update(rows, { automation: row.automation }, { fullness });
						weigh(tx, { ...row, fullness });
					}
				}, ctx);
				wake();
				return null;
			},
			typing: async ({ session }) => {
				typedAt.set(session, epochNow());
				return null;
			},
			press: ({ automation, person, name, text }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(rows, { automation });
					if (row?.shown !== 1) return null;
					tx.update(rows, { automation }, { shown: 0, nextAt: NEVER });
					const id = `${automation}:press:${uuidv7()}`;
					if (text !== null) tx.start(presses, { session: row.session, id, text, person, name });
					return null;
				}, ctx),
			forget: async ({ session }, ctx) => {
				await forget(session, ctx);
				return null;
			},
			rehome: async ({ session, list }, ctx) => {
				await rehome(session, list, ctx);
				return null;
			},
			empty: async ({ list }, ctx) => {
				await self.tx((tx) => dropWith(tx, inList(list)), ctx);
				wake();
				return null;
			},
		};
	});
}

/** The columns of `schedule` after its fire planned for `due`: a line may have no further date. */
function following(schedule: Schedule, now: number, due: number): Partial<Row> {
	try {
		return { nextAt: nextOf(schedule, now, due) ?? NEVER };
	} catch (error) {
		if (error instanceof ScheduleError) return { nextAt: NEVER, state: "done" };
		throw error;
	}
}

/** What `by` changes for a message under way in another's name: it must not arrive in theirs. News is in nobody's. */
const takenOver = (row: Row, by: By): Partial<Row> =>
	row.look === undefined && !isDeepStrictEqual(standsOn(row.setBy), standsOn(by)) ? { calledOff: row.fires } : {};
const standsOn = (by: By) => [personOf(by), ...peopleOf(by)];

const listed = (row: Row | undefined): Listed | null =>
	row === undefined ? null : { list: row.list, automation: automationOf(row) };

function automationOf(row: Row): Automation {
	const { automation, session, sessionName, name, text, schedule, bar, state, problem, nextAt, sentAt } = row;
	const { madeBy, setBy, madeAt, look, last, lastNews, failures, changes } = row;
	return {
		automation,
		session,
		sessionName,
		name,
		// Told as it is now, whatever an earlier version stored.
		text: bar === 1 ? NUDGE_TEXT : text,
		schedule,
		look:
			look === undefined
				? null
				: {
						rule: look.rule,
						question: look.question,
						to: look.to,
						signIn: look.signIn,
						last: last ?? null,
						lastNews: lastNews ?? null,
						failures,
						changes,
					},
		bar: bar === 1,
		state,
		problem,
		nextAt: nextAt === NEVER ? null : nextAt,
		sentAt: sentAt === 0 ? null : sentAt,
		madeBy,
		setBy,
		madeAt,
	};
}
