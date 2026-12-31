// Whether everybody who may open one place may read a session's chat too.
import {
	type Ctx,
	callerKeyOf,
	isChordError,
	type PersonId,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	reportError,
	type SessionId,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { OwnerAccess, RolePersons, type ServerRuntime, SessionAccess } from "@earendil-works/pi-roam/v1/server";

/**
 * Whether session `session`'s chat is closed to somebody, for what is written where others read it: it is Private, also
 * while only owners are here, or one who may open `project` (any place, a session too) may not read it: no role at the
 * session, or none on its agent alone. So is one nobody can ask about (archived, deleted).
 */
export async function isClosed(
	{ session, project }: { readonly session: SessionId; readonly project: WorkspaceId },
	host: ServerRuntime["host"],
	ctx: Ctx<PiRoamPrincipal>,
): Promise<boolean> {
	try {
		const info = (await ctx.get(Workspace, { workspace: session })).info.value;
		if (!info.present || info.private) return true;
		for (const person of (await ctx.get(RolePersons, { workspace: PI_WORKSPACE })).persons.value) {
			if ((await sees(person, project, host, ctx)) && !(await reads(person, session, ctx))) return true;
		}
		return false;
	} catch (error) {
		ctx.abortSignal?.throwIfAborted();
		if (!isChordError(error, "forbidden")) reportError(`who may read session ${session}`, error, ctx);
		return true;
	}
}

/**
 * Whether somebody who is no owner of this Pi may open `place`, for what nobody can ask any more who may read it, as an
 * archived session's kept chat; so does one nobody can ask about.
 */
export async function othersOpen(
	place: WorkspaceId,
	host: ServerRuntime["host"],
	ctx: Ctx<PiRoamPrincipal>,
): Promise<boolean> {
	try {
		for (const person of (await ctx.get(RolePersons, { workspace: PI_WORKSPACE })).persons.value) {
			const callerKey = callerKeyOf({ kind: "person", person });
			if ((await ctx.get(OwnerAccess, { callerKey })).owner.value) continue;
			if (await sees(person, place, host, ctx)) return true;
		}
		return false;
	} catch (error) {
		ctx.abortSignal?.throwIfAborted();
		if (!isChordError(error, "forbidden")) reportError(`who may open ${place}`, error, ctx);
		return true;
	}
}

/** Whether `person` may read the chats of `session` now, as Pi Roam lets them in on its agent; nobody may an archived or removed one. */
export async function reads(person: PersonId, session: SessionId, root: Ctx<PiRoamPrincipal>): Promise<boolean> {
	const access = await root.get(SessionAccess, { session, callerKey: callerKeyOf({ kind: "person", person }) });
	try {
		return access.answer.value?.ticks.includes("read") === true;
	} finally {
		access.release();
	}
}

/** Whether everybody with a role on the Pi who may read `to` may read `from` too, as things stand now. */
export async function everyReader(from: SessionId, to: SessionId, root: Ctx<PiRoamPrincipal>): Promise<boolean> {
	const { persons } = await root.get(RolePersons, { workspace: PI_WORKSPACE });
	for (const person of persons.value)
		if ((await reads(person, to, root)) && !(await reads(person, from, root))) return false;
	return true;
}

/** Whether `session` is Private, or gone. */
export async function isPrivate(session: SessionId, root: Ctx<PiRoamPrincipal>): Promise<boolean> {
	const now = (await root.get(Workspace, { workspace: session })).info.value;
	return !now.present || now.private;
}

/** Whether `person` may open `place`, or read it where it is a session: a role on its agent alone lets them read it. */
async function sees(
	person: PersonId,
	place: WorkspaceId,
	host: ServerRuntime["host"],
	ctx: Ctx<PiRoamPrincipal>,
): Promise<boolean> {
	const principal = { kind: "person", person, name: "" } as const;
	if (await host.root((root) => isPresent(place, root), ctx, { principal })) return true;
	return reads(person, place as SessionId, ctx);
}

/** Whether the caller of `root` has a role at `workspace`. */
async function isPresent(workspace: WorkspaceId, root: Ctx<PiRoamPrincipal>): Promise<boolean> {
	try {
		return (await root.get(Workspace, { workspace })).info.value.present;
	} catch (error) {
		if (isChordError(error, "forbidden")) return false;
		throw error;
	}
}
