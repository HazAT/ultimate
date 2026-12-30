// Making the standing session exactly once. `makeWorkspace` takes no idempotency key, so the store first writes down
// a one-time name, the session is made under it, and its id is kept before it gets its own name. Whatever a crash cut
// off, the next run finds the session by that name instead of making another.
// One run at a time per @ultimate. The run is not cancelled with its caller: a make given up half way could still
// commit after the next run looked for it.

import {
	ArchivedPlace,
	BACKGROUND_CONTEXT,
	type Ctx,
	callerKeyOf,
	type FacetHost,
	forbidden,
	invalid,
	isChordError,
	method,
	NO_THING,
	nul,
	obj,
	PersonId,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	SessionId,
	ShareList,
	sessionOf,
	union,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { makeWorkspace, OwnerAccess, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { settled } from "../shared/errors.ts";
import { Held, type MainModel, MainModels, ownAdmin } from "./contract.server.ts";
import { StandingId } from "./contract.ts";
import { messages } from "./messages.ts";
import { agentPlugin } from "./plugin.ts";
import { AgentStore, type StandingRow } from "./store.ts";

export const SESSION_NAME = "@ultimate";
/** Where agents are listed by their session's name (Share, add people) it tells this one apart from each project's @ultimate. */
export const GLOBAL_NAME = "Ultimate (all projects)";
/** The global one's session's name before, renamed at its next `ensure` or `keep`; setup still makes its thing under it. */
export const FORMER_GLOBAL_NAME = "Ultimate";

/** @ultimate `standing`'s session: `ensure` answers it, made for `person` when there is none. */
export const StandingSession = agentPlugin.local("session", {
	version: 1,
	params: { standing: StandingId },
	members: {
		ensure: method(obj({ person: PersonId }), obj({ session: SessionId })),
		/** The same for the global one, whose session comes back from the archive too: as a fixed part of this Pi. */
		keep: method(obj({ person: PersonId }), obj({ session: SessionId })),
		/** The global one's thing was removed: its session loses its power and is archived. */
		end: method(obj({})),
		/** As `end`, for a thing that stays, with its memory: the next `keep` makes a new session. */
		retire: method(obj({})),
		/** The global one's session gets its Admin of all of this Pi again, as `person`; `null`: it has no session to give it. */
		admin: method(obj({ person: PersonId }), union([Held, nul()])),
	},
});

export function serveSession(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(StandingSession, ({ standing }, self) => {
		const runtime = self.registry(ServerRuntime);
		const modelSet = self.registry(MainModels);
		const made = (person: PersonId, ctx: Ctx<PiRoamPrincipal>) =>
			ensured(standing, person, modelSet.value, runtime.value.host, ctx);
		let last: Promise<unknown> = Promise.resolve();
		/** Runs `fn` after those before it, also when they failed. */
		const queued = <T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> => {
			const run = last.then(() => runtime.value.host.root(fn, BACKGROUND_CONTEXT));
			last = settled(run);
			return run;
		};
		return {
			ensure: ({ person }) => queued((ctx) => made(person, ctx)),
			keep: ({ person }) =>
				queued(async (ctx) => {
					const store = await ctx.get(AgentStore, {});
					// One cut off half way may have left a session without its power: ended first, then made anew.
					if (await store.isRetired({ standing }, ctx)) {
						await retired(standing, runtime.value.host, ctx);
						await store.retire({ standing, retired: false }, ctx);
					}
					await broughtBack(standing, runtime.value.host, ctx);
					return made(person, ctx);
				}),
			end: () =>
				queued(async (ctx) => {
					await powerless(standing, runtime.value.host, ctx);
					return (await ctx.get(AgentStore, {})).clear({ standing }, ctx);
				}),
			retire: () =>
				queued(async (ctx) => {
					// First: from here on nothing makes it a session, whatever is cut off.
					await (await ctx.get(AgentStore, {})).retire({ standing, retired: true }, ctx);
					return retired(standing, runtime.value.host, ctx);
				}),
			// In turn with `retire`: one given after it would outlive the undo.
			admin: ({ person }) =>
				queued(async (ctx) => {
					const session = await keptSession(standing, ctx);
					if (session === null) return null;
					if (await isAdmin(session, ctx)) return { session, given: false };
					await makeAdmin(session, person, runtime.value.host, ctx);
					return { session, given: true };
				}),
		};
	});
}

async function ensured(
	standing: StandingId,
	person: PersonId,
	modelSet: MainModel,
	host: ServerRuntime["host"],
	ctx: Ctx<PiRoamPrincipal>,
): Promise<{ readonly session: SessionId }> {
	const store = await ctx.get(AgentStore, {});
	const isGlobal = (await store.maker({ standing }, ctx)) !== null;
	if (await store.isRetired({ standing }, ctx))
		throw invalid("args", "agent: Ultimate was taken off this Pi", { message: messages.message("retired") });
	const things = await ctx.get(Things, {});
	let row = await store.intend({ standing }, ctx);
	if (row.session !== "") {
		const [state] = await things.archivedOf({ workspaces: [row.session] }, ctx);
		if (state?.archived === true)
			throw invalid("args", `agent: the standing session ${row.session} is archived`, {
				message: messages.message("archived"),
			});
		if (state === undefined) {
			// Removed, and this plugin not told yet.
			await store.gone({ session: row.session }, ctx);
			row = await store.intend({ standing }, ctx);
		}
	}
	let { session } = row;
	if (session === "") {
		// One who is no owner may open the session there is, not make one.
		await ownerOnly(person, ctx);
		const found = await sessionNamed(row.project, row.making, ctx);
		// Whoever makes a session stays its Admin. The global one is for owners as long as they are: nobody's by name.
		const by = isGlobal ? { kind: "plugin" as const, plugin: agentPlugin.name } : { kind: "person" as const, person };
		const make = async () => {
			const model = await modelSet("ultimate", row.project, ctx);
			// What is left out, the place's defaults give.
			const input = { ...(isGlobal && { shared: false }), ...(model && { model }) };
			const args = { workspace: row.project, name: row.making, input, by };
			return (await makeWorkspace(things, SessionWorkspace, args, ctx)).workspace;
		};
		session = sessionOf(found ?? (await make()));
		await store.made({ standing, session }, ctx);
	}
	if (row.making !== "") {
		// Only once its id is kept: whoever has power over this Pi is known here, also after a crash.
		if (isGlobal) await makeAdmin(session, person, host, ctx);
		const workspace = await ctx.get(Workspace, { workspace: session });
		// The server has every tick. A name someone chose meanwhile stays.
		if (workspace.info.value.name === row.making)
			await withTicks(workspace, "rename")!.setName({ name: isGlobal ? GLOBAL_NAME : SESSION_NAME }, ctx);
		await store.named({ standing }, ctx);
	} else if (isGlobal) {
		const workspace = await ctx.get(Workspace, { workspace: session });
		if (workspace.info.value.name === FORMER_GLOBAL_NAME)
			await withTicks(workspace, "rename")!.setName({ name: GLOBAL_NAME }, ctx);
	}
	return { session };
}

/**
 * The session of global @ultimate `standing` that is to be Admin of all of this Pi: not retired, made and named (a make under
 * way gives it its role itself), and not archived; else `null`. A project's @ultimate has none.
 */
export async function keptSession(standing: StandingId, ctx: Ctx<PiRoamPrincipal>): Promise<SessionId | null> {
	const store = await ctx.get(AgentStore, {});
	if ((await store.maker({ standing }, ctx)) === null || (await store.isRetired({ standing }, ctx))) return null;
	const [row] = (await store.standings.one.page({ standing }, 1, ctx)).items;
	if (!row?.session || row.making !== "") return null;
	const [state] = await (await ctx.get(Things, {})).archivedOf({ workspaces: [row.session] }, ctx);
	return state?.archived === false ? sessionOf(row.session) : null;
}

/** Whether `session`'s agents have a row of their own at Pi that makes them Admin of all of it. */
export async function isAdmin(session: SessionId, ctx: Ctx<PiRoamPrincipal>): Promise<boolean> {
	const pi = await (await ctx.get(Things, {})).pi({}, ctx);
	const watch = await (await ctx.get(ShareList, { workspace: pi, thing: NO_THING })).list.watch(ctx);
	await watch.stop();
	return watch.value.rows.some((row) => row.party.kind === "agent" && row.party.session === session && ownAdmin(row));
}

/** Makes `session`'s agents Admin of all of this Pi, as owner `person`: Pi Roam lets only a person give a role. */
function makeAdmin(session: SessionId, person: PersonId, host: ServerRuntime["host"], ctx: Ctx<PiRoamPrincipal>) {
	return host.root(
		async (as) => {
			const share = withTicks(await as.get(Workspace, { workspace: PI_WORKSPACE }), "share");
			if (share === undefined) throw notOwner();
			await share.setRole({ party: { kind: "agent", session }, role: "admin" }, as);
		},
		ctx,
		{ principal: { kind: "person", person, name: "" } },
	);
}

/** Restores the session of global @ultimate `standing` where somebody archived it. */
async function broughtBack(
	standing: StandingId,
	host: ServerRuntime["host"],
	ctx: Ctx<PiRoamPrincipal>,
): Promise<void> {
	const [row] = (await (await ctx.get(AgentStore, {})).standings.one.page({ standing }, 1, ctx)).items;
	const things = await ctx.get(Things, {});
	const [state] = row?.session ? await things.archivedOf({ workspaces: [row.session] }, ctx) : [];
	if (!row || state?.archived !== true) return;
	await asOwner(host, ctx, async (as) => {
		await (await archivePlaceOf(row.session, as)).archiveWorkspace({ workspace: row.session, archived: false }, as);
	});
}

/**
 * Archives the session of global @ultimate `standing`, which nobody keeps any more: without that no rule holds for its
 * agents, so they lose their power over this Pi first, also where it is archived already. Answers its row as it was.
 */
async function powerless(
	standing: StandingId,
	host: ServerRuntime["host"],
	ctx: Ctx<PiRoamPrincipal>,
): Promise<StandingRow | undefined> {
	const store = await ctx.get(AgentStore, {});
	const things = await ctx.get(Things, {});
	const [row] = (await store.standings.one.page({ standing }, 1, ctx)).items;
	// One whose make was cut off has only its one-time name.
	const session = row && (row.session || (row.making && (await sessionNamed(row.project, row.making, ctx))));
	const [state] = session ? await things.archivedOf({ workspaces: [session] }, ctx) : [];
	if (session && state !== undefined) await takePower(sessionOf(session), state.archived, host, ctx);
	return row;
}

/** Has global @ultimate `standing` be without a session. Safe to repeat. */
async function retired(standing: StandingId, host: ServerRuntime["host"], ctx: Ctx<PiRoamPrincipal>): Promise<null> {
	const row = await powerless(standing, host, ctx);
	const store = await ctx.get(AgentStore, {});
	if (row?.session) return store.gone({ session: row.session }, ctx);
	return row === undefined ? null : store.named({ standing }, ctx);
}

async function takePower(
	session: SessionId,
	archived: boolean,
	host: ServerRuntime["host"],
	ctx: Ctx<PiRoamPrincipal>,
): Promise<void> {
	const { parent } = archived ? {} : (await ctx.get(Workspace, { workspace: session })).info.value;
	await asOwner(host, ctx, async (as) => {
		const place = parent
			? withTicks(await as.get(Workspace, { workspace: parent }), "move")!
			: await archivePlaceOf(session, as);
		// An archive keeps its agents' role out of reach, and a restore would bring it back.
		if (archived) await place.archiveWorkspace({ workspace: session, archived: false }, as);
		const pi = withTicks(await as.get(Workspace, { workspace: PI_WORKSPACE }), "share")!;
		await pi.unsetRole({ party: { kind: "agent", session } }, as);
		await place.archiveWorkspace({ workspace: session, archived: true }, as);
	});
}

/** Runs `fn` as this Pi's own owner. */
async function asOwner(
	host: ServerRuntime["host"],
	ctx: Ctx<PiRoamPrincipal>,
	fn: (as: Ctx<PiRoamPrincipal>) => Promise<void>,
): Promise<void> {
	const person = await (await ctx.get(Things, {})).owner({}, ctx);
	await host.root(fn, ctx, { principal: { kind: "person", person, name: "" } });
}

/** Where archived session `session` is restored, as `as`, an owner, may. */
async function archivePlaceOf(session: SessionId, as: Ctx<PiRoamPrincipal>) {
	const place = as.get(ArchivedPlace, { workspace: session });
	const parent = await place
		.then(({ parent }) => until(parent, () => true, as))
		.catch((error) => {
			if (!isChordError(error, "forbidden")) throw error;
			// Pi Roam restores nothing inside an archived place, and leaves what is archived its role.
			const text = "Ultimate's session is in a project that is archived: restore that project first";
			throw invalid("args", `agent: ${text}`, { message: messages.message("inArchive") });
		});
	return withTicks(await as.get(Workspace, { workspace: parent }), "move")!;
}

/** The session right in `project` with the one-time name `name`, if a make cut off left one. */
async function sessionNamed(
	project: WorkspaceId,
	name: string,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<WorkspaceId | undefined> {
	const { children } = await ctx.get(Workspace, { workspace: project });
	const { rows } = await until(children, () => true, ctx);
	return rows.find((row) => row.kind === SessionWorkspace.name && row.name === name)?.workspace;
}

/** Refuses `person` without the owner flag. */
export async function ownerOnly(person: PersonId, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	const access = await ctx.get(OwnerAccess, { callerKey: callerKeyOf({ kind: "person", person }) });
	if (!access.owner.value) throw notOwner();
}

export function notOwner(): Error {
	return forbidden("agent: only an owner makes @ultimate", { message: messages.message("ownerOnly") });
}
