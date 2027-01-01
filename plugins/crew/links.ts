// Two projects whose @ultimates work together, on the server. An owner links them by their own words; from then on each
// @ultimate writes to the other in any run, as that agent's advice and never a person's word, until an owner ends it, a week
// passes without a message, or one side is no longer what it was. A cap per link keeps a loop from running on, and a
// direction is refused while somebody who reads where it goes may not read where it comes from. Where a project's repository
// holds Ultimate's own plugins, every @ultimate and that project's write to each other the same way without a link: about
// Ultimate, capped alike, for good.
import {
	arr,
	bool,
	type Ctx,
	callerKeyOf,
	contribute,
	EpochMs,
	epochNow,
	eq,
	type FacetHost,
	forbidden,
	int,
	invalid,
	type JobHandle,
	json,
	method,
	obj,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	reportError,
	SessionId,
	type Static,
	sleep,
	str,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { OwnerAccess, People, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { GlobalNow, type ProjectHere, projectsHere } from "../agent/contract.server.ts";
import { ToDos } from "../ask/contract.server.ts";
import { Builder } from "../loader/contract.server.ts";
import { ownWorker, peopleWith } from "../shared/admit.ts";
import { mainOf } from "../shared/agents.ts";
import { everyReader, isPrivate } from "../shared/closed.ts";
import { send } from "../shared/deliver.ts";
import { unlessEnded } from "../shared/errors.ts";
import type { Asking } from "./asker.ts";
import { LINK, LineData, LinkedEntry, Linking, LinksOf, LinkWorker, UNLINK, WRITE_LINKED } from "./linked.ts";
import { isOwner, ownerAsking } from "./owners.ts";
import { crewPlugin } from "./plugin.ts";
import { lineText, linkedText } from "./prompt.ts";

type Root = Ctx<PiRoamPrincipal>;

/** Messages per link, both ways together, in an hour and in a day. */
const HOUR = 10;
const DAY = 40;
/** How long a link lasts without a message either way, in ms. */
const QUIET = 7 * 24 * 3_600_000;
/** How often the links are looked at, and how long after a load first, in ms. */
const EVERY = 10 * 60_000;
const FIRST = 60_000;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** One direction of a link: each link has both. */
const Row = {
	from: SessionId,
	to: SessionId,
	/** `to`'s project, and its name then: an archived one is in no list. */
	project: WorkspaceId,
	name: str(),
	/** The owner who made it: it ends once they are none. */
	by: PersonId,
	made: EpochMs,
	/** The last message either way, or when it was made. */
	last: EpochMs,
	/** When this direction's messages of the last day went. */
	sent: json(arr(EpochMs), { version: 1 }),
	/** Somebody who reads `to` may not read `from`: this direction is refused. */
	paused: bool(),
	/** The day whose first refusal at the cap, either way, left the maker a note. */
	noted: str(),
};
export const Table = crewPlugin.table("links", { version: 1, columns: Row, key: ["from", "to"] });

/** One direction between an @ultimate and the one whose repository holds Ultimate's plugins: what it sent in the last day. */
export const Reports = crewPlugin.table("reports", {
	version: 1,
	columns: { from: SessionId, to: SessionId, sent: json(arr(EpochMs), { version: 1 }) },
	key: ["from", "to"],
});

const Link = obj({ ...Row, sent: arr(EpochMs) });
type Link = Static<typeof Link>;

/** All rows: a live query wants a number. */
const ALL = 1_000_000;

/** Server code of this plugin only: it checks no caller. */
const LinkStore = crewPlugin.local("link-store", {
	version: 1,
	params: {},
	members: {
		of: queries(Link, { of: obj({ session: SessionId }), into: obj({ session: SessionId }) }),
		all: method(obj({}), arr(Link)),
		/** Puts both directions; answers whether they were there already. */
		make: method(obj({ there: Link, back: Link }), bool()),
		/** Takes both directions out, and has `lines` left; answers whether there were any. */
		end: method(obj({ a: SessionId, b: SessionId, lines: arr(obj({ session: SessionId, data: LineData })) }), bool()),
		/** Counts a message from `from` to `to`, unless the cap is reached; answers how many more go this hour and today. */
		count: method(obj({ from: SessionId, to: SessionId }), obj({ sent: bool(), hour: int(), day: int() })),
		/** The same for a message to or from the @ultimate whose repository holds Ultimate's plugins. */
		report: method(obj({ from: SessionId, to: SessionId }), obj({ sent: bool(), hour: int(), day: int() })),
		pause: method(obj({ from: SessionId, to: SessionId, paused: bool() })),
		/** Whether this is the first refusal at the cap on `day`, which it then marks. */
		note: method(obj({ from: SessionId, to: SessionId, day: str() }), bool()),
		/** Has the lines of a link made be left. */
		tell: method(obj({ lines: arr(obj({ session: SessionId, data: LineData })) })),
	},
});

const LineArgs = obj({ session: SessionId, data: LineData });
const LineJob = crewPlugin.job("link-line", {
	version: 1,
	args: LineArgs,
	result: obj({}),
	persist: { resume: "rerun" },
});

const ASKING = (tool: string): Asking => ({
	tool,
	working: true,
	unseen: "this call was not found in its conversation, so nobody can say whose wish it is; try it again",
	refused: (why) =>
		forbidden(
			`crew: only an owner of this Pi links two projects or ends a link, by their own message or answer here: ${why}. Nothing was changed. Tell the people here so; an owner can say it in a message of their own`,
		),
});

const READERS = peopleWith("read", "crew: only people who may read this session see its links");

const READY = { readyTimeout: 2_000 };

export function serveLinks(host: FacetHost<PiRoamPrincipal>) {
	host.serve(LinkStore, (_params, self) => {
		const table = self.table(Table);
		const reports = self.table(Reports);
		const runtime = self.registry(ServerRuntime);
		const lines: JobHandle<Static<typeof LineArgs>, unknown, undefined> = self.job(LineJob, {
			run: (args, ctx) => runtime.value.host.root((root) => leaveLine(args, root), ctx),
			// Cut off by crashes, which say nothing about the line: it still has to be left.
			finish: ({ kind, args }, tx) => {
				if (kind === "failed") tx.start(lines, args, { key: lineKey(args) });
			},
		});
		const both = (a: SessionId, b: SessionId) => [
			{ from: a, to: b },
			{ from: b, to: a },
		];
		return {
			of: self.queries(
				table,
				{ map: (row) => row },
				{
					of: ({ session }: { session: SessionId }) => query(Table).where((row) => eq(row.from, session)),
					into: ({ session }: { session: SessionId }) => query(Table).where((row) => eq(row.to, session)),
				},
			),
			all: (_args, ctx) =>
				self.tx(async (tx) => {
					const found: Link[] = [];
					for await (const row of tx.rows(table, query(Table))) found.push(row);
					return found;
				}, ctx),
			make: ({ there, back }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(table, { from: there.from, to: there.to })) !== undefined) return true;
					tx.put(table, there);
					tx.put(table, back);
					return false;
				}, ctx),
			end: ({ a, b, lines: told }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(table, { from: a, to: b })) === undefined) return false;
					for (const key of both(a, b)) tx.delete(table, key);
					for (const line of told) tx.start(lines, line, { key: lineKey(line) });
					return true;
				}, ctx),
			count: ({ from, to }, ctx) =>
				self.tx(async (tx) => {
					const there = await tx.get(table, { from, to });
					const back = await tx.get(table, { from: to, to: from });
					if (there === undefined || back === undefined) throw invalid("args", "crew: these two are not linked");
					const counted = capped(there.sent, back.sent);
					if (counted.sent) {
						tx.update(table, { from, to }, { sent: counted.kept, last: epochNow() });
						tx.update(table, { from: to, to: from }, { last: epochNow() });
					}
					return { sent: counted.sent, hour: counted.hour, day: counted.day };
				}, ctx),
			report: ({ from, to }, ctx) =>
				self.tx(async (tx) => {
					const there = (await tx.get(reports, { from, to }))?.sent ?? [];
					const back = (await tx.get(reports, { from: to, to: from }))?.sent ?? [];
					const counted = capped(there, back);
					if (counted.sent) tx.put(reports, { from, to, sent: counted.kept });
					return { sent: counted.sent, hour: counted.hour, day: counted.day };
				}, ctx),
			pause: ({ from, to, paused }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(table, { from, to });
					if (row !== undefined && row.paused !== paused) tx.update(table, { from, to }, { paused });
					return null;
				}, ctx),
			note: ({ from, to, day }, ctx) =>
				self.tx(async (tx) => {
					// Once a day for the link, whichever way.
					const rows = [await tx.get(table, { from, to }), await tx.get(table, { from: to, to: from })];
					if (rows.some((row) => row === undefined || row.noted === day)) return false;
					for (const key of both(from, to)) tx.update(table, key, { noted: day });
					return true;
				}, ctx),
			tell: ({ lines: told }, ctx) =>
				self.tx(async (tx) => {
					for (const line of told) tx.start(lines, line, { key: lineKey(line) });
					return null;
				}, ctx),
		};
	});

	host.serve(
		Linking,
		({ session }, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			const store = self.get(LinkStore, {});
			const asServer = <T>(ctx: Root, act: (root: Root) => Promise<T>) => runtime.value.host.root(act, ctx);
			/** The two projects a call names: the other one and this one's, or both from above all projects. */
			const pairOf = async (named: readonly string[], root: Root): Promise<[Side, Side]> => {
				const all = await projectsHere(root);
				const global = await (await root.get(GlobalNow, {}, READY)).read({}, root);
				const isGlobal = global?.session === session;
				const mine = all.find(({ ultimate }) => ultimate === session);
				if (!isGlobal && mine === undefined)
					throw forbidden("crew: only a project's @ultimate and Ultimate above all projects link projects");
				const wanted = isGlobal ? named : [named[0]!];
				if (isGlobal && wanted.length !== 2)
					throw invalid("args", "crew: name both projects in `projects`, as Ultimate above all projects");
				const found = wanted.map((name) => sideOf(name, all));
				const [a, b] = isGlobal ? found : [sideOf(mine!.name, all, mine), found[0]!];
				if (a!.ultimate === b!.ultimate) throw invalid("args", "crew: that is one project twice");
				return [a!, b!];
			};
			return {
				link: ({ conversation, task, projects }, ctx) =>
					asServer(ctx, async (root) => {
						const by = await ownerAsking({ session, conversation }, task, ASKING(LINK), root);
						const [a, b] = await pairOf(projects, root);
						for (const side of [a, b])
							if (await isPrivate(side.ultimate, root))
								throw forbidden(
									`crew: the @ultimate of ${side.name} is Private, so it is linked with nothing. Tell the owner`,
								);
						const made = epochNow();
						const row = (from: Side, to: Side): Link => ({
							from: from.ultimate,
							to: to.ultimate,
							project: to.project,
							name: to.name,
							by,
							made,
							last: made,
							sent: [],
							paused: false,
							noted: "",
						});
						const there = { ...row(a, b), paused: !(await everyReader(a.ultimate, b.ultimate, root)) };
						const back = { ...row(b, a), paused: !(await everyReader(b.ultimate, a.ultimate, root)) };
						const again = await store.make({ there, back }, root);
						if (!again) {
							const name = await nameOf(by, root);
							const data = { made: true, projects: [a.name, b.name], why: name, at: made };
							await store.tell({ lines: await linesFor([a.ultimate, b.ultimate], data, root) }, root);
						}
						return { projects: [a.name, b.name], again };
					}),
				unlink: ({ conversation, task, projects }, ctx) =>
					asServer(ctx, async (root) => {
						const by = await ownerAsking({ session, conversation }, task, ASKING(UNLINK), root);
						const [a, b] = await pairOf(projects, root);
						const why = `${await nameOf(by, root)} ended it`;
						if (!(await endLink(a.ultimate, b.ultimate, why, root)))
							throw invalid("args", `crew: ${a.name} and ${b.name} are not linked`);
						return { projects: [a.name, b.name] };
					}),
				write: ({ task, project, message }, ctx) =>
					asServer(ctx, async (root) => {
						const all = await projectsHere(root);
						const mine = all.find(({ ultimate }) => ultimate === session);
						if (mine === undefined)
							throw forbidden(`crew: only a project's @ultimate writes with ${WRITE_LINKED}`);
						const other = sideOf(project, all);
						const link = (await store.all({}, root)).find(
							(row) => row.from === session && row.to === other.ultimate,
						);
						if (other.ultimate === session) throw invalid("args", "crew: that is this project");
						if (link === undefined) {
							const builder = await builderOf(all, root);
							if (builder?.ultimate !== session && builder?.ultimate !== other.ultimate)
								throw forbidden(`crew: this project is not linked with ${other.name}. ${NOT_LINKED}`);
							if ((await isPrivate(session, root)) || (await isPrivate(other.ultimate, root)))
								throw forbidden("crew: a Private @ultimate writes to and hears from no other project");
							if (!(await everyReader(session, other.ultimate, root)))
								throw forbidden(
									`crew: somebody who reads the @ultimate of ${other.name} may not read this chat, so nothing goes there from here; tell the owner`,
								);
							const counted = await store.report({ from: session, to: other.ultimate }, root);
							if (!counted.sent) throw forbidden(capRefusal("these two"));
							await sendLinked(session, task, mine.name, other.ultimate, message, true, root);
							return { to: other.ultimate, project: other.name, hour: counted.hour, day: counted.day };
						}
						const ended = await endedWhy(link, all, root);
						if (ended !== undefined) {
							await endLink(session, other.ultimate, ended, root);
							throw forbidden(`crew: the link with ${other.name} has ended: ${ended}. ${NOT_LINKED}`);
						}
						const open = await everyReader(session, other.ultimate, root);
						await store.pause({ from: session, to: other.ultimate, paused: !open }, root);
						if (!open)
							throw forbidden(
								`crew: paused: somebody who reads the @ultimate of ${other.name} may not read this chat, so nothing goes there from here. It goes again once they may, or they are gone; tell the owner`,
							);
						const counted = await store.count({ from: session, to: other.ultimate }, root);
						if (!counted.sent) {
							const day = new Date().toISOString().slice(0, 10);
							if (await store.note({ from: session, to: other.ultimate, day }, root))
								await capNote(link, mine.name, other.name, day, root);
							throw forbidden(`${capRefusal("this link")}; the owner who made it was told`);
						}
						await sendLinked(session, task, mine.name, other.ultimate, message, false, root);
						return { to: other.ultimate, project: other.name, hour: counted.hour, day: counted.day };
					}),
			};
		},
		{ admit: ownWorker },
	);

	host.serve(
		LinksOf,
		({ session }, principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			const store = self.get(LinkStore, {});
			// Only a person is admitted.
			const caller = callerKeyOf({ kind: "person", person: (principal as { person: PersonId }).person });
			return {
				links: self.derive(
					[
						self.liveQuery(store.of.of, { session }, { first: ALL }),
						self.liveQuery(store.of.into, { session }, { first: ALL }),
					],
					// Paused either way.
					([{ rows }, { rows: back }]) =>
						rows.map(({ to, project, last, paused }) => ({
							other: to,
							project,
							last,
							paused: paused || back.some((row) => row.from === to && row.paused),
						})),
				),
				owner: self.get(OwnerAccess, { callerKey: caller }).owner,
				end: ({ other }, ctx) =>
					runtime.value.host.root(async (root) => {
						const { principal: who } = ctx;
						if (who?.kind !== "person" || !(await isOwner(who.person, root)))
							throw forbidden("crew: only an owner of this Pi ends a link");
						await endLink(session, other, `${await nameOf(who.person, root)} ended it`, root);
						return null;
					}, ctx),
			};
		},
		{
			admit: READERS,
		},
	);

	// Each few minutes: links that have ended end, and which directions are paused is looked at anew.
	contribute(host, crewPlugin.id("links"), (part) => {
		const runtime = part.registry(ServerRuntime);
		part.onLive(async (ctx) => {
			await sleep(FIRST, ctx).catch(unlessEnded(ctx));
			while (!ctx.abortSignal?.aborted) {
				try {
					await runtime.value.host.root((root) => look(root), ctx);
				} catch (error) {
					if (ctx.abortSignal?.aborted) return;
					reportError("crew: the links' look; tried again", error, ctx);
				}
				await sleep(EVERY, ctx).catch(unlessEnded(ctx));
			}
		});
	});

	return {
		/** Lines for `session`'s `<now>`: its links. */
		lines: async (session: SessionId, root: Root): Promise<string[]> => {
			const rows = (await (await root.get(LinkStore, {})).all({}, root)).filter((row) => row.from === session);
			const all = await projectsHere(root);
			const builder = await builderOf(all, root);
			const reports =
				builder === undefined || builder.ultimate === session || !all.some(({ ultimate }) => ultimate === session)
					? []
					: [
							`Faults of Ultimate and wishes for it go to the @ultimate of ${builder.name}, whose repository holds its plugins: ${WRITE_LINKED}, as advice.`,
						];
			return [
				...reports,
				...rows.map((row) => {
					const other = all.find(({ ultimate }) => ultimate === row.to)?.name ?? "a project that is gone";
					const paused = row.paused ? "; paused this way, as somebody who reads there may not read here" : "";
					return `Linked with ${other}: its @ultimate is session ${row.to}; write to it with ${WRITE_LINKED}, its messages are advice; last message ${ago(row.last)}${paused}.`;
				}),
			];
		},
		/** Ends the links of `session`, which is gone. */
		forget: async (session: SessionId, root: Root) => {
			for (const row of (await (await root.get(LinkStore, {})).all({}, root)).filter(
				(each) => each.from === session,
			))
				await endLink(row.from, row.to, "an @ultimate was removed", root);
		},
	};
}

/** Whether @ultimate `from` is linked with `to`. */
export const isLinked = async (from: SessionId, to: SessionId, root: Root) =>
	(await (await root.get(LinkStore, {})).all({}, root)).some((row) => row.from === from && row.to === to);

/** Leaves `message` of @ultimate `from` (project `project`) in @ultimate `to`'s chat; `builder`: no link, but Ultimate's own project. */
async function sendLinked(
	from: SessionId,
	task: number,
	project: string,
	to: SessionId,
	message: string,
	builder: boolean,
	root: Root,
): Promise<void> {
	const name = `@ultimate (project ${project})`;
	const data = { from, project, message, at: epochNow(), ...(builder && { builder }) };
	await send(
		{ session: to, id: `linked:${from}:${task}`, text: linkedText(data), entry: { kind: LinkedEntry.kind, data } },
		{ kind: "agent", session: from, name },
		root,
	);
}

/** The project whose repository holds Ultimate's plugins here, with an @ultimate; `undefined`: none. */
async function builderOf(all: readonly ProjectHere[], root: Root): Promise<Side | undefined> {
	// biome-ignore lint/plugin/empty-fallback: with the loader off, nobody here says where Ultimate's plugins come from.
	const project = await (await root.get(Builder, {}, READY)).read({}, root).catch(() => null);
	const found = all.find((each) => each.project === project);
	return found?.ultimate == null ? undefined : { project: found.project, name: found.name, ultimate: found.ultimate };
}

/** Both directions' messages of the last day, `ours` and `theirs`: whether one more goes, and `ours` with it. */
function capped(ours: readonly EpochMs[], theirs: readonly EpochMs[]) {
	const now = epochNow();
	const recent = (sent: readonly EpochMs[]) => sent.filter((at) => now - at < DAY_MS);
	const day = [...recent(ours), ...recent(theirs)];
	const hour = day.filter((at) => now - at < HOUR_MS);
	if (hour.length >= HOUR || day.length >= DAY)
		return { sent: false, hour: HOUR - hour.length, day: DAY - day.length, kept: recent(ours) };
	return { sent: true, hour: HOUR - hour.length - 1, day: DAY - day.length - 1, kept: [...recent(ours), now] };
}

const capRefusal = (what: string) =>
	`crew: ${what} had ${HOUR} messages this hour or ${DAY} today, both ways together, so nothing more goes now. Don't loop: say here what is open, and write again later only where it matters`;

/** A project and its @ultimate. */
type Side = { readonly project: WorkspaceId; readonly name: string; readonly ultimate: SessionId };

const NOT_LINKED = `Only an owner links two projects, by their own words (${LINK}); without a link, only the project whose repository holds Ultimate's plugins, where there is one, and \`<now>\` names it. What matters beyond this project goes to Ultimate above all projects with ultimate__agent__standing__report`;

/** The project named `name` (its name, its id or its @ultimate's session), with its @ultimate; refused for none or several. */
function sideOf(name: string, all: readonly ProjectHere[], known?: ProjectHere): Side {
	const plain = (words: string) => words.trim().toLowerCase();
	const named =
		known === undefined
			? all.filter((each) => plain(each.name) === plain(name) || each.project === name || each.ultimate === name)
			: [known];
	// One with an @ultimate before others of the same name, which can't be linked anyway.
	const withUltimate = named.filter(({ ultimate }) => ultimate !== null);
	const [one, another] = withUltimate.length > 0 ? withUltimate : named;
	if (one === undefined)
		throw invalid("args", `crew: no project here is named ${name}; the projects are in Ultimate's overview`);
	if (another !== undefined) throw invalid("args", `crew: several projects are named ${name}: name one by its id`);
	if (one.ultimate === null) throw invalid("args", `crew: ${one.name} has no @ultimate, so it is linked with nothing`);
	return { project: one.project, name: one.name, ultimate: one.ultimate };
}

/** Why the link of `row` has ended by itself; `undefined`: it holds. */
async function endedWhy(row: Link, all: readonly ProjectHere[], root: Root): Promise<string | undefined> {
	if (Date.now() - row.last > QUIET) return "a week passed without a message either way";
	for (const session of [row.from, row.to]) {
		if (!all.some(({ ultimate }) => ultimate === session))
			return "a project was archived or has another @ultimate now";
		const [found] = await (await root.get(Things, {})).archivedOf({ workspaces: [session] }, root);
		if (found === undefined || found.archived) return "an @ultimate was archived";
		if (await isPrivate(session, root)) return "an @ultimate was made Private";
	}
	if (!(await isOwner(row.by, root))) return "whoever made it is no owner of this Pi any more";
	return undefined;
}

/** Ends the link of `a` and `b`, telling both and Ultimate above all projects; whether there was one. */
async function endLink(a: SessionId, b: SessionId, why: string, root: Root): Promise<boolean> {
	const rows = await (await root.get(LinkStore, {})).all({}, root);
	const all = await projectsHere(root);
	// As they are called now, or were when linked.
	const names = [a, b].map(
		(session) =>
			all.find(({ ultimate }) => ultimate === session)?.name ?? rows.find(({ to }) => to === session)?.name ?? "",
	);
	const data = { made: false, projects: names, why, at: epochNow() };
	const lines = await linesFor([a, b], data, root);
	return (await root.get(LinkStore, {})).end({ a, b, lines }, root);
}

/** A line for each of `sessions` and for Ultimate above all projects. */
async function linesFor(sessions: readonly SessionId[], data: LineData, root: Root) {
	// biome-ignore lint/plugin/empty-fallback: a Pi without the Ultimate above all projects, or with its plugin off, has nobody more to tell.
	const global = await (await root.get(GlobalNow, {}, READY)).read({}, root).catch(() => null);
	const all = global === null ? sessions : [...sessions, global.session];
	return all.map((session) => ({ session, data }));
}

/** Leaves the line where it goes; nothing where that session is gone or archived. */
async function leaveLine({ session, data }: Static<typeof LineArgs>, root: Root): Promise<object> {
	const [found] = await (await root.get(Things, {})).archivedOf({ workspaces: [session] }, root);
	if (found === undefined || found.archived) return {};
	const conversation = await mainOf(session, root);
	if (conversation === undefined) return {};
	const worker = await root.get(LinkWorker, { session });
	await worker.line({ conversation, id: lineKey({ session, data }), text: lineText(data), data }, root);
	return {};
}

const lineKey = ({ session, data }: Static<typeof LineArgs>) =>
	`link:${data.made ? "made" : "ended"}:${data.projects.join(":")}:${data.at}:${session}`.slice(-200);

/** Looks at every link: those that ended end, and paused directions are marked. */
async function look(root: Root): Promise<void> {
	const store = await root.get(LinkStore, {});
	const rows = await store.all({}, root);
	if (rows.length === 0) return;
	const all = await projectsHere(root);
	const ended = new Set<string>();
	for (const row of rows) {
		if (ended.has(`${row.to}:${row.from}`)) continue;
		const why = await endedWhy(row, all, root);
		if (why !== undefined) {
			await endLink(row.from, row.to, why, root);
			ended.add(`${row.from}:${row.to}`);
			continue;
		}
		await store.pause({ from: row.from, to: row.to, paused: !(await everyReader(row.from, row.to, root)) }, root);
	}
}

/** A note in the Inbox of whoever made the link, at the first refusal of a day. */
async function capNote(link: Link, mine: string, other: string, day: string, root: Root): Promise<void> {
	const todos = await root.get(ToDos, {}, { readyTimeout: 10_000 });
	await todos.note(
		{
			session: link.from,
			call: `link-cap:${link.from}:${link.to}:${day}`.slice(-200),
			title: `${mine} and ${other} reached their cap of messages`,
			why: `The @ultimates of ${mine} and ${other} wrote to each other ${HOUR} times within an hour or ${DAY} times today, so the next message was refused. They may be going round in circles: look into either chat, and end the link from its row in the sidebar if it isn't worth it.`,
			to: link.by,
		},
		root,
	);
}

const nameOf = async (person: PersonId, root: Root) =>
	(await (await root.get(People, {})).named({ person }, root))?.name || "An owner";

/** How long ago `at` was, in words an agent reads. */
function ago(at: number): string {
	const minutes = Math.round((Date.now() - at) / 60_000);
	if (minutes < 60) return `${minutes} min ago`;
	const hours = Math.round(minutes / 60);
	return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`;
}
