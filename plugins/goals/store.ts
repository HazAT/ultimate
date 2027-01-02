// The plugin's store: every goal, the persisted job that keeps a goal's watchdog and @ultimate's news in line with it, and
// what the watchdog told. Server code of this plugin only: it checks no caller, only whether a hands-off goal's person
// still has their right.
import { createHash } from "node:crypto";
import {
	and,
	arr,
	bool,
	type ColumnsOf,
	type Context,
	type Ctx,
	callerKeyOf,
	EpochMs,
	epochNow,
	eq,
	type FacetHost,
	int,
	invalid,
	type JobHandle,
	json,
	method,
	nul,
	obj,
	opt,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	type RowOf,
	reportError,
	SessionId,
	type Static,
	sleep,
	str,
	type Tx,
	union,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime, SessionAccess, Things } from "@earendil-works/pi-roam/v1/server";
import { ToDos } from "../ask/contract.server.ts";
import { Automations } from "../automations/contract.server.ts";
import { deliver, untilDone } from "../shared/deliver.ts";
import { Goal, GoalId, GoalsId, type May, News, Press, Someone, Start, Step, WATCH_MS, What } from "./contract.ts";
import { awayOf, criteriaOf, decidesFor, pressed, stepped, watcherOf } from "./goal.ts";
import { messages } from "./messages.ts";
import { goalsPlugin } from "./plugin.ts";
import { newsText, WATCH, watchedText } from "./prompt.ts";
import { type Finding, findingsOf } from "./watch.ts";

const PLUGIN = { plugin: goalsPlugin.name, name: "Goals" };

/** How often open goals are looked at: whether a hands-off goal's person still has the right, and whether the watchdog is there. */
const LOOK_MS = 30_000;

/** The watchdog tells a person who isn't hands-off at most this often in their Inbox. */
const NOTE_MS = 60 * 60_000;

/** How long the automations may take to answer that they are there. */
const AUTOMATIONS_MS = 5_000;

/** The number of a goal that is gone, in its job's arguments. */
const GONE = -1;

export const Boards = goalsPlugin.table("boards", {
	version: 1,
	columns: { goals: GoalsId, session: SessionId },
	key: ["goals"],
});

/** What @ultimate is still to hear, by its change's number; `by`: whose press it was (`null`: nobody's). */
const Untold = obj({ rev: int(), what: What, by: union([Someone, nul()]) });

export const Rows = goalsPlugin.table("goals", {
	version: 1,
	columns: {
		goal: GoalId,
		goals: GoalsId,
		/** The start that made it. */
		call: str(),
		open: int(),
		/** Its changes so far. */
		rev: int(),
		/** 1 while a watchdog of it may exist (its automation). */
		reminds: int(),
		news: json(union([Untold, nul()]), { version: 1 }),
		value: json(Goal, { version: 1 }),
	},
	key: ["goal"],
	indexes: { by_goals: ["goals", "goal"], by_call: ["call", "goal"], by_open: ["open", "goal"] },
});
type Row = RowOf<ColumnsOf<typeof Rows>>;

/**
 * What the watchdog of a goal told: the findings @ultimate heard of (`told`) and those its person read of in their Inbox
 * (`noted`), while they last; and when that person was told last.
 */
export const Watches = goalsPlugin.table("watches", {
	version: 1,
	columns: {
		goal: GoalId,
		told: json(arr(str()), { version: 1 }),
		noted: json(arr(str()), { version: 1 }),
		notedAt: EpochMs,
		/** How many messages it sent @ultimate: with the findings, what names the next one. */
		sent: int(),
	},
	key: ["goal"],
});

type WatchRow = RowOf<ColumnsOf<typeof Watches>>;

/**
 * Whose own switch made a goal hands-off, with what that lets @ultimate do since: land the goal's branches without another
 * owner's yes. Written only as that person switches it on (a press, a start, their own words), and gone with hands-off.
 */
export const Grants = goalsPlugin.table("grants", {
	version: 1,
	columns: { goal: GoalId, person: PersonId },
	key: ["goal"],
});

/** A short name for what `found` holds, the same for the same findings. */
const idOf = (found: readonly Finding[]) =>
	createHash("sha256")
		.update(found.map(({ key }) => key).join("\n"))
		.digest("hex")
		.slice(0, 16);

const FollowJob = goalsPlugin.job("follow", {
	version: 1,
	args: obj({ goal: GoalId, rev: int() }),
	result: obj({}),
	persist: { resume: "rerun" },
});

const ID = { goals: GoalsId };
const One = obj(ID);

export const GoalsStore = goalsPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		boards: queries(obj({ session: SessionId }), { one: One }),
		goals: queries(Goal, { of: One }),
		/** @ultimate's session is `session` now. */
		point: method(obj({ ...ID, session: SessionId })),
		/** `told`: @ultimate hears of it by a message; not of one it started itself. */
		start: method(obj({ ...ID, start: Start, by: Someone, told: bool() }), Goal),
		/** `told`: @ultimate hears of it by a message; not of one it made itself from their words. */
		press: method(obj({ ...ID, goal: GoalId, press: Press, by: Someone, told: opt(bool()) }), Goal),
		/** @ultimate's, on the open goal. */
		step: method(obj({ ...ID, step: Step }), Goal),
		/** Looks at `goals`' hands-off goal now, as every 30 seconds. */
		look: method(One),
		/** The watchdog's look at `goal`: tells what holds it up, once each; answers what it did. */
		watch: method(obj({ goal: GoalId }), str()),
		/** Who switched `goal` hands-off on themselves, since the grant came (`Grants`); `null`: nobody did. */
		grantOf: method(obj({ goal: GoalId }), union([PersonId, nul()])),
		empty: method(One),
	},
});

/** The automations; it fails soon while their plugin is off. */
const automationsOf = (root: Ctx<PiRoamPrincipal>) => root.get(Automations, {}, { readyTimeout: AUTOMATIONS_MS });

/** What `person` may do at `session` now; `undefined`: nothing, also while it is archived. */
export async function mayOf(
	person: PersonId,
	session: SessionId,
	root: Ctx<PiRoamPrincipal>,
): Promise<May | undefined> {
	const access = await root.get(SessionAccess, { session, callerKey: callerKeyOf({ kind: "person", person }) });
	const ticks = access.answer.value?.ticks ?? [];
	if (ticks.includes("configure")) return "edit";
	if (ticks.includes("send")) return "start";
	return ticks.includes("read") ? "see" : undefined;
}

export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(GoalsStore, (_params, self) => {
		const boards = self.table(Boards);
		const rows = self.table(Rows);
		const watches = self.table(Watches);
		const grants = self.table(Grants);
		/** The goals whose watchdog could not be made, told once. */
		const unwatched = new Set<GoalId>();
		const things = self.get(Things, {});
		const runtime = self.registry(ServerRuntime);
		const openOnes = query(Rows).where((row) => eq(row.open, 1));
		const openOf = async (tx: Tx, goals: GoalsId): Promise<Row | undefined> => {
			const open = query(Rows).where((row) => and(eq(row.goals, goals), eq(row.open, 1)));
			return (await tx.page(rows, open, 1)).items[0];
		};

		const jobs: JobHandle<{ goal: GoalId; rev: number }, unknown, undefined> = self.job(FollowJob, {
			run: async ({ goal }, ctx) => {
				await untilDone(
					`goals: following ${goal}`,
					() => runtime.value.host.root((root) => follow(goal, root), ctx).then(() => true),
					ctx,
				);
				return {};
			},
			finish: async ({ kind, args: { goal, rev } }, tx) => {
				const now = (await tx.get(rows, { goal }))?.rev ?? GONE;
				// Changed meanwhile, or cut off by crashes, which say nothing about the goal: once more.
				if (kind === "failed" || now !== rev) tx.start(jobs, { goal, rev: now }, { key: goal });
			},
		});

		/** `goal` with the session it is worked on in, unless either is gone. */
		const found = (goal: GoalId, ctx: Context) =>
			self.tx(async (tx) => {
				const row = await tx.get(rows, { goal });
				const board = row && (await tx.get(boards, { goals: row.goals }));
				return row && board && { row, session: board.session };
			}, ctx);

		/** Tells @ultimate the news and brings the watchdog in line with the goal; safe to repeat. */
		const follow = async (goal: GoalId, root: Ctx<PiRoamPrincipal>): Promise<void> => {
			const now = await found(goal, root);
			const place = now && (await placeOf(now.session, root));
			const watcher = now && watcherOf(now.row.value);
			// First, as what @ultimate is told to do depends on whether a watchdog comes. Without its session there is nobody to
			// wake, and its automations went with it.
			if (now !== undefined && watcher !== undefined && place !== undefined) {
				await remind(now, watcher, root);
				// That can take seconds: what changed meanwhile has a run of its own, and what was to be told may not hold any more.
				const after = await found(goal, root);
				if (after?.row.rev !== now.row.rev || after.session !== now.session) return;
			}
			if (now?.row.news && place !== undefined) await tell(now.row, now.row.news, now.session, root);
			if (watcher !== undefined || now?.row.reminds === 0) return;
			// Tried again until it is gone: it must not come back with a plugin that was off.
			await (await automationsOf(root)).remove({ plugin: goalsPlugin.name, key: goal }, root);
			await self.tx(async (tx) => {
				const row = await tx.get(rows, { goal });
				if (row !== undefined && watcherOf(row.value) === undefined) tx.update(rows, { goal }, { reminds: 0 });
				tx.delete(watches, { goal });
			}, root);
		};
		/** Has the watchdog there for `watcher`, whom it runs for, and notes on a hands-off goal whether it is. */
		const remind = async (
			{ row: { goal, value }, session }: { row: Row; session: SessionId },
			watcher: Someone,
			root: Ctx<PiRoamPrincipal>,
		) => {
			let reminded = true;
			try {
				const automations = await automationsOf(root);
				// Noted before it is made, so that it goes with the goal also after a crash. While there are none, nothing is to go.
				await self.tx(async (tx) => {
					if ((await tx.get(rows, { goal })) !== undefined) tx.update(rows, { goal }, { reminds: 1 });
				}, root);
				await automations.ensure(
					{
						plugin: goalsPlugin.name,
						key: goal,
						title: PLUGIN.name,
						session,
						name: "Goal watchdog",
						text: WATCH,
						schedule: { kind: "every", ms: value.every },
						for: { kind: "person", person: watcher.person, name: watcher.name },
						look: { rule: WATCH, to: "agent" },
						// It watches a goal that waits, too: nobody else would see what holds it up.
						paused: false,
					},
					root,
				);
				unwatched.delete(goal);
			} catch (error) {
				if (root.abortSignal?.aborted) throw error;
				// Once: the automations may be off for good, and the goal says it.
				if (!unwatched.has(goal)) reportError(`goals: no watchdog for ${goal}; tried again`, error, root);
				unwatched.add(goal);
				reminded = false;
			}
			await self.tx(async (tx) => {
				const row = await tx.get(rows, { goal });
				const still = row && decidesFor(row.value);
				if (row && still && still.reminded !== reminded)
					tx.update(rows, { goal }, { value: { ...row.value, handsOff: { ...still, reminded } } });
			}, root);
		};
		/** What the watchdog of `goal` finds now, told once each: to @ultimate, and to its person in the Inbox. */
		const watch = async (goal: GoalId, root: Ctx<PiRoamPrincipal>): Promise<string> => {
			const now = await found(goal, root);
			if (now === undefined || now.row.value.end !== null) return "The goal has ended.";
			const { value } = now.row;
			const away = decidesFor(value);
			const open = value.criteria.flatMap(({ text, state }) => (state === "met" ? [] : [text]));
			const findings: Finding[] = await findingsOf(now.session, { open, since: value.at }, runtime.value.host, root);
			if (value.waiting !== "")
				findings.push({
					key: `paused:${value.waiting}`,
					text: `@ultimate waits for: ${value.waiting}`,
					people: true,
				});
			// Hands-off, @ultimate answers for its person; else what waits for people is theirs alone to hear of.
			const forAgent = findings.filter(({ people }) => away !== undefined || !people);
			const forPerson = away === undefined ? findings.filter(({ people }) => people) : [];
			const known = await self.tx((tx) => tx.get(watches, { goal }), root);
			const told = forAgent.filter(({ key }) => !known?.told.includes(key));
			const untold = forPerson.filter(({ key }) => !known?.noted.includes(key));
			const noting = untold.length > 0 && epochNow() - (known?.notedAt ?? 0) >= NOTE_MS;
			// What is over is forgotten: should it come back, it is told again.
			const still = (keys: readonly string[], of: Finding[]) =>
				keys.filter((key) => of.some((one) => one.key === key));
			/** Records, after each delivery on its own, what was told: one that fails doesn't have the other told again. */
			const record = (set: (before: WatchRow | undefined) => Partial<WatchRow>) =>
				self.tx(async (tx) => {
					const before = await tx.get(watches, { goal });
					const base: WatchRow = {
						goal,
						told: still(before?.told ?? [], forAgent),
						noted: still(before?.noted ?? [], forPerson),
						notedAt: before?.notedAt ?? (0 as EpochMs),
						sent: before?.sent ?? 0,
					};
					tx.put(watches, { ...base, ...set(before) });
				}, root);
			if (told.length > 0) {
				const text = watchedText(told, value);
				// Named by what it tells and how many came before: tried again after a crash, it is the same message; the same
				// findings back after they were over are a new one.
				const id = `${goal}:watch:${known?.sent ?? 0}:${idOf(told)}`;
				await deliver({ session: now.session, id, text }, PLUGIN, root);
				await record((before) => ({
					told: [...still(before?.told ?? [], forAgent), ...told.map(({ key }) => key)],
					sent: (before?.sent ?? 0) + 1,
				}));
			} else await record(() => ({}));
			if (noting) {
				const todos = await root.get(ToDos, {}, { readyTimeout: AUTOMATIONS_MS });
				const why = `${forPerson.map(({ text }) => `- ${text}`).join("\n")}\n\nThe goal: ${value.text}`;
				const call = `${goal}:watch:${known?.notedAt ?? 0}:${idOf(untold)}`;
				const title = "The goal waits for people";
				await todos.note({ session: now.session, call, title, why, to: value.by.person }, root);
				await record((before) => ({
					noted: [...still(before?.noted ?? [], forPerson), ...untold.map(({ key }) => key)],
					notedAt: epochNow(),
				}));
			}
			const parts = [
				...(told.length === 0
					? []
					: [`told @ultimate ${told.length === 1 ? "one thing" : `${told.length} things`}`]),
				...(noting ? [`told ${value.by.name} in the Inbox`] : []),
			];
			if (parts.length > 0) return `${parts.join(", ")} that hold the goal up.`;
			return findings.length === 0 ? "Nothing holds the goal up." : "Nothing new holds the goal up.";
		};
		const tell = async (
			{ goal, value }: Row,
			{ rev, what, by }: Static<typeof Untold>,
			session: SessionId,
			root: Ctx<PiRoamPrincipal>,
		) => {
			const entry = { kind: News.kind, data: { goal, what } };
			await deliver(
				{ session, id: `${goal}:${rev}`, text: newsText(what, value), entry, whenBusy: "steer" },
				by === null ? PLUGIN : { kind: "person", person: by.person, name: by.name },
				root,
			);
			await self.tx(async (tx) => {
				if ((await tx.get(rows, { goal }))?.news?.rev === rev) tx.update(rows, { goal }, { news: null });
			}, root);
		};
		const placeOf = async (session: SessionId, ctx: Context) =>
			(await things.archivedOf({ workspaces: [session] }, ctx))[0];

		/** In `tx`: `row` with `value`, and `what` for @ultimate to hear, from `by` if they pressed. */
		const put = (tx: Tx, row: Row, value: Goal, what?: What, by: Someone | null = null): Goal => {
			const rev = row.rev + 1;
			// Its newest news replaces what @ultimate hasn't heard yet, and an end of its own is none to it.
			const kept = value.end === null ? row.news : null;
			// Hands-off ended, or went to somebody else: whatever it let @ultimate do ends with it.
			if (decidesFor(value)?.person !== decidesFor(row.value)?.person || value.end !== null)
				tx.delete(grants, { goal: row.goal });
			const news = what === undefined ? kept : { rev, what, by };
			tx.put(rows, { ...row, value, rev, news, open: value.end === null ? 1 : 0 });
			tx.start(jobs, { goal: row.goal, rev }, { key: row.goal });
			return value;
		};

		/** Whether open goal `row` has its watchdog, and a hands-off one still its person. */
		const look = async ({ goal, value }: Row, root: Ctx<PiRoamPrincipal>): Promise<void> => {
			const now = value.end === null ? await found(goal, root) : undefined;
			// An archived session takes everybody's rights for a while: nobody lost theirs.
			if (now === undefined || (await placeOf(now.session, root))?.archived !== false) return;
			const away = decidesFor(value);
			const may = away && (await mayOf(away.person, now.session, root));
			await self.tx(async (tx) => {
				const row = await tx.get(rows, { goal });
				if (row === undefined || decidesFor(row.value)?.person !== away?.person) return;
				if (away !== undefined && (may === undefined || may === "see"))
					put(tx, row, { ...row.value, handsOff: { ...away, lost: true } }, "lost");
				// The watchdog may be missing: deleted or paused in its list, or its plugin was off.
				else tx.start(jobs, { goal, rev: row.rev }, { key: goal });
			}, root);
		};
		self.onLive(async (ctx) => {
			for (;;) {
				const open = await self.tx(async (tx) => {
					const all: Row[] = [];
					for await (const row of tx.rows(rows, openOnes)) all.push(row);
					return all;
				}, ctx);
				for (const row of open)
					try {
						await runtime.value.host.root((root) => look(row, root), ctx);
					} catch (error) {
						if (ctx.abortSignal?.aborted) return;
						reportError(`goals: looking at ${row.goal}; tried again`, error, ctx);
					}
				await sleep(LOOK_MS, ctx);
			}
		});

		return {
			boards: self.queries(
				boards,
				{ map: ({ session }) => ({ session }) },
				{ one: ({ goals }: Static<typeof One>) => query(Boards).where((row) => eq(row.goals, goals)) },
			),
			goals: self.queries(
				rows,
				{ map: ({ value }) => value },
				{
					of: ({ goals }: Static<typeof One>) =>
						query(Rows)
							.where((row) => eq(row.goals, goals))
							.orderBy((row) => row.goal, "desc"),
				},
			),
			point: ({ goals, session }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(boards, { goals }))?.session === session) return null;
					tx.put(boards, { goals, session });
					// A new @ultimate takes over an open goal: its watchdog goes there.
					const open = await openOf(tx, goals);
					if (open !== undefined) put(tx, open, open.value);
					return null;
				}, ctx),
			start: async ({ goals, start, by, told }, ctx) => {
				// @ultimate reads the goal right after its own start: whether a watchdog comes is known by then.
				const reminded =
					told ||
					!start.handsOff ||
					(await runtime.value.host.root(automationsOf, ctx).then(
						() => true,
						() => false,
					));
				return self.tx(async (tx) => {
					// A page chooses its own ids: none of them is taken for a chat message's.
					const call = `${told ? "" : "chat:"}${goals}:${start.call}`;
					const known = await tx.page(
						rows,
						query(Rows).where((row) => eq(row.call, call)),
						1,
					);
					const [before] = known.items;
					if (before !== undefined) {
						if (!told && before.value.text !== start.text)
							throw invalid("args", "goals: this message already started a goal; propose the next one");
						return before.value;
					}
					if ((await openOf(tx, goals)) !== undefined)
						throw invalid("args", "goals: this project has an open goal; it ends before another one starts", {
							message: messages.message("oneOpen"),
						});
					const goal = uuidv7() as string as GoalId;
					const value: Goal = {
						goal,
						text: start.text,
						by,
						proposed: start.proposed,
						at: epochNow(),
						every: start.every ?? WATCH_MS,
						criteria: criteriaOf(start.criteria),
						decisions: [],
						handsOff: start.handsOff ? { ...awayOf(by), reminded } : null,
						waiting: "",
						end: null,
					};
					const row: Row = { goal, goals, call, open: 1, rev: 0, reminds: 0, news: null, value };
					const done = told ? put(tx, row, value, "started", by) : put(tx, row, value);
					if (start.handsOff) tx.put(grants, { goal, person: by.person });
					return done;
				}, ctx);
			},
			press: ({ goals, goal, press, by, told = true }, ctx) =>
				self.tx(async (tx) => {
					const row = await openOf(tx, goals);
					if (row?.goal !== goal) throw invalid("args", "goals: this goal has ended");
					const what = press.kind === "end" ? "ended" : press.on ? "handsOff" : "handsOn";
					const value = pressed(row.value, press, by);
					const done = told ? put(tx, row, value, what, by) : put(tx, row, value);
					if (press.kind === "handsOff" && press.on) tx.put(grants, { goal, person: by.person });
					return done;
				}, ctx),
			step: ({ goals, step }, ctx) =>
				self.tx(async (tx) => {
					const row = await openOf(tx, goals);
					if (row === undefined) throw invalid("args", "goals: no goal is open");
					return put(tx, row, stepped(row.value, step));
				}, ctx),
			watch: ({ goal }, ctx) => runtime.value.host.root((root) => watch(goal, root), ctx),
			grantOf: ({ goal }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(rows, { goal });
					const person = (await tx.get(grants, { goal }))?.person;
					const away = row && decidesFor(row.value);
					return person !== undefined && away?.person === person ? person : null;
				}, ctx),
			look: async ({ goals }, ctx) => {
				const open = await self.tx((tx) => openOf(tx, goals), ctx);
				if (open !== undefined) await runtime.value.host.root((root) => look(open, root), ctx);
				return null;
			},
			empty: ({ goals }, ctx) =>
				self.tx(async (tx) => {
					const open = await openOf(tx, goals);
					// Without its goal, the job removes the watchdog.
					if (open?.reminds === 1) tx.start(jobs, { goal: open.goal, rev: GONE }, { key: open.goal });
					for await (const { goal } of tx.rows(
						rows,
						query(Rows).where((row) => eq(row.goals, goals)),
					)) {
						tx.delete(watches, { goal });
						tx.delete(grants, { goal });
					}
					tx.deleteWhere(rows, (row) => eq(row.goals, goals));
					tx.delete(boards, { goals });
					return null;
				}, ctx),
		};
	});
}
