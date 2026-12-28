// The server side: the list's kind over the store, the way from a session to its list, and the contract for plugins.
import { isDeepStrictEqual } from "node:util";
import {
	allow,
	type Ctx,
	callerKeyOf,
	constant,
	defineFacet,
	deny,
	forbidden,
	invalid,
	keyedEntries,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type RolePlaceRow,
	RolePlaces,
	type SessionId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	People,
	RequestOutcomeOf,
	ServerRuntime,
	SessionAccess,
	serveRequestTypes,
	thingServer,
	WorkspaceKindOf,
} from "@earendil-works/pi-roam/v1/server";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { GlobalNow, isStanding, NowParts } from "../agent/contract.server.ts";
import { AnswerEntry, ASK } from "../ask/contract.ts";
import { type Asking, askersOf } from "../shared/asked.ts";
import { actsOf, unread } from "./acts.ts";
import { NUDGE_NAME, NUDGE_TEXT } from "./by-self.ts";
import { Automations, OwnLooks } from "./contract.server.ts";
import { AUTOMATIONS_MAX, type Automation, type By, Fired, Nudge, ScheduleKind, type Shown, toV4 } from "./contract.ts";
import { listFor, nameOf } from "./lists.ts";
import { messages } from "./messages.ts";
import { AskedBy, ListOf } from "./own.ts";
import { automationsPlugin } from "./plugin.ts";
import { ReportRequest } from "./report.ts";
import { isBy, mayWrite, type Party, personOf } from "./rights.ts";
import { nextOf, type Schedule, ScheduleError, wordsOf } from "./schedule.ts";
import { unnamed } from "./setter.ts";
import { AutomationsStore, serveStore } from "./store.ts";

/** The sessions a reader has a role in. */
type Roles = ReadonlyMap<WorkspaceId, RolePlaceRow>;

/** The most automations the global @ultimate is told of, those due next first. */
const EVERYWHERE = 200;

const ALLOWED = allow({});
/** How a call's askers are looked up. */
const ASKING: Asking = {
	unseen: "this call was not found in its conversation, so nobody can say whose wish it is; try it again",
	refused: (why) => forbidden(`automations: ${why}`),
};
const KINDS = { answer: AnswerEntry.kind, ask: ASK, fired: Fired.kind };
const REFUSED = deny("automations: only a session's own agents ask for its list");

const NOT_HERE = deny("automations: the hint is for the people who may write to this session");
const NO_WRITER = forbidden("automations: only somebody who may write to this session presses there");

/** How full @ultimate's context gets before people are asked, in percent, until they set it themselves. */
const NUDGE_ABOVE = 40;
/** What a press says, in the person's name. @ultimate's prompt names the first (`../agent/prompt.ts`). */
const PRESSED = {
	improve: "Run a self-improvement pass, then compact.",
	compact: "Compact now.",
	later: null,
} as const;

/** Whether `session` is a project's @ultimate or Ultimate above the projects, which both get the nudge. */
async function isUltimate(session: SessionId, runtime: ServerRuntime, root: Ctx<PiRoamPrincipal>): Promise<boolean> {
	if (await isStanding(session, runtime, root)) return true;
	// Its plugin may be off: then there is none.
	// biome-ignore lint/plugin/empty-fallback: its plugin may be off: then there is no Ultimate above the projects.
	const global = await root.get(GlobalNow, {}, { readyTimeout: 2_000 }).catch(() => undefined);
	return (await global?.read({}, root))?.session === session;
}

/** What a holder of an older version gives or gets, where nothing in it changed. */
const same = <T>(value: T): T => value;

/** `by` for a reader with `roles`: a session they have no role in stays unnamed. */
function namedFor(by: By, roles: Roles): By {
	const actor = by.kind === "plugin" ? by.for : by;
	return actor?.kind === "agent" && !roles.has(actor.session) ? unnamed(by) : by;
}

/** `automation` as person `party` with `roles` sees it; `undefined`: not at all. The methods decide by `rights.ts` again. */
function shownTo(party: Party, roles: Roles, automation: Automation): Shown | undefined {
	const place = roles.get(automation.session);
	const { madeBy, setBy } = automation;
	const own = isBy(setBy, party) || (place !== undefined && isBy(madeBy, party));
	if (place === undefined && !own) return undefined;
	const edits = place?.role === "editor" || place?.role === "admin";
	return {
		// Whoever set it may stop it, and reads nothing of a session that isn't theirs any more.
		...(place === undefined ? unread(automation) : automation),
		sessionName: place?.name ?? automation.sessionName,
		madeBy: namedFor(madeBy, roles),
		setBy: namedFor(setBy, roles),
		mayRead: place !== undefined,
		mayRemove: own || edits,
		mayUse: (own && place?.role === "participant") || edits,
	};
}

export default defineFacet((host, self) => {
	host.serve(OwnLooks, {
		compose: (table, { report }) => keyedEntries(table, (own) => ({ [own.plugin]: own }), report),
	});
	serveStore(host);
	serveRequestTypes(self, [ReportRequest]);
	self.contribute(SessionRemoved, async (session, ctx) => {
		await (await ctx.get(AutomationsStore, {})).forget({ session }, ctx);
	});
	host.serve(
		AskedBy,
		({ session }, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			return {
				askers: ({ conversation, task }, ctx) =>
					runtime.value.host.root((root) => askersOf({ session, conversation }, task, ASKING, KINDS, root), ctx),
			};
		},
		{
			admit: ({ session }, principal) =>
				constant(principal.kind === "worker" && principal.session === session ? ALLOWED : REFUSED),
		},
	);
	host.serve(
		ListOf,
		({ session }, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			return {
				open: ({ make }, ctx) =>
					runtime.value.host.root(async (root) => {
						const store = await root.get(AutomationsStore, {});
						const list = await listFor(session, make, root);
						// Moved to another project since: its automations go along.
						if (list !== null) await store.rehome({ session, list }, root);
						return list;
					}, ctx),
				answerers: ({ request }, ctx) =>
					runtime.value.host.root(async (root) => {
						const { value } = (await root.get(RequestOutcomeOf, { request })).outcome;
						if (value.kind !== "resolved")
							throw forbidden("automations: nobody can say who answered this question");
						return value.answers.map(({ person }) => person);
					}, ctx),
				nudge: (_args, ctx) =>
					runtime.value.host.root(async (root) => {
						const store = await root.get(AutomationsStore, {});
						const key = `nudge:${session}`;
						// Made once: from then on it is as people set it.
						if ((await store.byKey({ key }, root)) !== null || !(await isUltimate(session, runtime.value, root)))
							return null;
						const list = (await listFor(session, true, root))!;
						const sessionName = await nameOf(session, root);
						const by = { kind: "plugin", name: "Ultimate", for: null } as const;
						const schedule = { kind: "context", above: NUDGE_ABOVE } as const;
						const made = { list, key, session, sessionName, name: NUDGE_NAME, text: NUDGE_TEXT };
						await store.ensure({ ...made, schedule, bar: true, by }, root);
						return null;
					}, ctx),
				measured: async (fullness, ctx) => {
					await (await ctx.get(AutomationsStore, {})).measured({ session, fullness }, ctx);
					return null;
				},
			};
		},
		{
			admit: ({ session }, principal) =>
				constant(principal.kind === "worker" && principal.session === session ? ALLOWED : REFUSED),
		},
	);
	host.serve(
		Nudge,
		({ session }, _principal, _admitted, self) => {
			const store = self.get(AutomationsStore, {});
			const runtime = self.registry(ServerRuntime);
			return {
				shown: self.derive([self.liveQuery(store.bars.of, { session }, { first: 1 })], ([{ rows }]) => {
					if (rows[0] === undefined) return null;
					const { automation, fullness, bySelfAt } = rows[0];
					const { tokens, window, compactsAt } = fullness;
					return { automation, tokens, window, compactsAt, bySelfAt };
				}),
				typing: (_args, ctx) => runtime.value.host.root((root) => store.typing({ session }, root), ctx),
				press: ({ automation, button }, ctx) => {
					const { principal } = ctx;
					return runtime.value.host.root(async (root) => {
						// The link's own principal, never an argument.
						if (principal?.kind !== "person") throw NO_WRITER;
						const { person } = principal;
						const found = (await store.one({ automation }, root))?.automation;
						const party = { kind: "person", person } as const;
						if (found?.session !== session || !(await mayWrite(runtime.value.host, party, session, root)))
							throw NO_WRITER;
						const name = (await (await root.get(People, {})).named({ person }, root))?.name ?? "";
						return store.press({ automation, person, name, text: PRESSED[button] }, root);
					}, ctx);
				},
			};
		},
		{
			admit: ({ session }, principal, self) => {
				if (principal.kind !== "person") return constant(NOT_HERE);
				const { answer } = self.get(SessionAccess, { session, callerKey: callerKeyOf(principal) });
				return self.derive([answer], ([given]) => (given?.ticks.includes("send") ? ALLOWED : NOT_HERE));
			},
		},
	);
	thingServer(host, ScheduleKind, {
		accepts: {
			4: {
				state: { automations: (rows) => rows.map(toV4) },
				methods: {
					list: { args: same, result: (rows) => rows.map(toV4) },
					create: { args: same, result: toV4 },
					update: { args: same, result: toV4 },
					pause: { args: same, result: toV4 },
					resume: { args: same, result: toV4 },
					run: { args: same, result: toV4 },
					remove: { args: same, result: same },
					runs: { args: same, result: same },
					script: { args: same, result: same },
					attempt: { args: same, result: same },
				},
			},
			// Version 6 only added a tick.
			5: {},
		},
		implement: ({ thing: list, caller, self }) => {
			const store = self.get(AutomationsStore, {});
			const runtime = self.registry(ServerRuntime);
			return {
				automations: () => {
					if (caller.kind === "agent") return constant([]);
					const rows = self.liveQuery(store.automations.ofList, { list }, { first: AUTOMATIONS_MAX });
					if (caller.kind === "server")
						return self.derive([rows], ([{ rows }]) =>
							rows.map((row) => ({ ...row, mayRead: true, mayUse: true, mayRemove: true })),
						);
					// Held as the caller: the sessions they have a role in, live.
					const places = self.get(RolePlaces, {
						under: PI_WORKSPACE,
						kind: SessionWorkspace.name,
						containers: false,
						makes: "",
						activity: false,
					});
					return self.derive([rows, places.list], ([{ rows }, { rows: found }]) => {
						const roles: Roles = new Map(found.map((place) => [place.workspace, place]));
						return rows.flatMap((row) => shownTo(caller, roles, row) ?? []);
					});
				},
				...actsOf(list, caller, () => runtime.value.host),
			};
		},
		making: async ({ workspace }, ctx) => {
			const { kind } = await ctx.get(WorkspaceKindOf, { workspace });
			if (kind.value === SessionWorkspace.name)
				throw invalid("args", "automations: a project keeps the list, not a session", {
					message: messages.message("inSession"),
				});
		},
		deleted: async (list, ctx) => {
			await (await ctx.get(AutomationsStore, {})).empty({ list }, ctx);
		},
	});
	self.contribute(NowParts, {
		name: automationsPlugin.name,
		lines: async () => [],
		everywhere: async (ctx) => {
			const all = await (await ctx.get(AutomationsStore, {})).everywhere({ limit: EVERYWHERE }, ctx);
			return all.map(({ session, name, schedule, state, problem }) => ({
				session,
				does: `has the automation "${name}" (${wordsOf(schedule)}${state === "on" ? "" : `, paused: ${problem}`})`,
			}));
		},
	});
	host.serve(
		Automations,
		(_params, self) => {
			const store = self.get(AutomationsStore, {});
			const runtime = self.registry(ServerRuntime);
			const keyOf = ({ plugin, key }: { plugin: string; key: string }) => `plugin:${plugin}:${key}`;
			return {
				ensure: ({ plugin, key, title, for: whom, look, ...made }, ctx) =>
					runtime.value.host.root(async (root) => {
						const kept = keyOf({ plugin, key });
						const known = (await store.byKey({ key: kept }, root))?.automation;
						// An unchanged one may be done, its last date passed.
						if (known === undefined || !isDeepStrictEqual(known.schedule, made.schedule))
							checkSchedule(made.schedule);
						const by = { kind: "plugin", name: title, for: whom ?? null } as const;
						if (look !== undefined) ownChecked(made.schedule, by);
						const own = look && { plugin, key, rule: look.rule, to: look.to ?? ("inbox" as const) };
						const list = (await listFor(made.session, true, root))!;
						const sessionName = await nameOf(made.session, root);
						const automation = await store.ensure(
							{ ...made, list, key: kept, sessionName, by, ...(own === undefined ? {} : { own }) },
							root,
						);
						if (automation === null) throw invalid("args", "automations: this list is full: delete some first");
						return automation;
					}, ctx),
				reaches: async ({ automation }, ctx) => {
					const found = (await store.one({ automation }, ctx))?.automation;
					if (found === undefined) return null;
					const { session: writes, schedule } = found;
					return { writes, waits: schedule.kind === "answer" ? schedule.session : null };
				},
				read: async (kept, ctx) => (await store.byKey({ key: keyOf(kept) }, ctx))?.automation ?? null,
				pause: async (kept, ctx) => {
					const found = await store.byKey({ key: keyOf(kept) }, ctx);
					if (found !== null) await store.pause({ automation: found.automation.automation }, ctx);
					return null;
				},
				remove: async (kept, ctx) => {
					const found = await store.byKey({ key: keyOf(kept) }, ctx);
					if (found !== null) await store.remove({ automation: found.automation.automation }, ctx);
					return null;
				},
			};
		},
		{
			accepts: {
				4: {
					methods: {
						ensure: { args: same, result: toV4 },
						read: { args: same, result: (found) => found && toV4(found) },
					},
				},
				// Version 6 only added a look to `ensure`.
				5: { methods: { ensure: { args: same, result: same } } },
			},
		},
	);
});

/** Refuses a plugin's own look that can't be: one needs a time, and a person whom its cards reach. */
function ownChecked(schedule: Schedule, by: By): void {
	if (!["once", "every", "cron"].includes(schedule.kind))
		throw invalid("args", "automations: a look goes by a time, an interval or a cron line");
	if (personOf(by) === null)
		throw invalid("args", "automations: a look needs `for`: the person or agent it runs for, whose cards it shows");
}

/** Refuses a schedule that can't be, in words. */
function checkSchedule(schedule: Schedule): void {
	try {
		nextOf(schedule, Date.now());
	} catch (error) {
		throw error instanceof ScheduleError ? invalid("args", `automations: ${error.message}`) : error;
	}
}
