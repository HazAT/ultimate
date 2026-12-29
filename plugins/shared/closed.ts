// Whether everybody who may open one place may open a session too, and whether only owners may open one.
import {
	type Ctx,
	callerKeyOf,
	isChordError,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	reportError,
	type SessionId,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { OwnerAccess, RolePersons, type ServerRuntime } from "@earendil-works/pi-roam/v1/server";

/**
 * Whether session `session` is closed to somebody, for what is written where others read it: it is Private, also while
 * only owners are here, or one who may open `project` (any place) may not open it. So is one nobody can ask about
 * (archived, deleted).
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
			const opens = (workspace: WorkspaceId) =>
				host.root((root) => isPresent(workspace, root), ctx, { principal: { kind: "person", person, name: "" } });
			if ((await opens(project)) && !(await opens(session))) return true;
		}
		return false;
	} catch (error) {
		ctx.abortSignal?.throwIfAborted();
		if (!isChordError(error, "forbidden")) reportError(`who may open session ${session}`, error, ctx);
		return true;
	}
}

/**
 * Whether only owners of this Pi may open `workspace` now: nobody else has a role there or above it that reaches it. So is
 * one nobody can ask about.
 */
export async function isOwnersAlone(
	workspace: WorkspaceId,
	host: ServerRuntime["host"],
	ctx: Ctx<PiRoamPrincipal>,
): Promise<boolean> {
	for (const person of (await ctx.get(RolePersons, { workspace: PI_WORKSPACE })).persons.value) {
		const key = callerKeyOf({ kind: "person", person });
		if ((await ctx.get(OwnerAccess, { callerKey: key })).owner.value) continue;
		const opens = await host.root((root) => isPresent(workspace, root), ctx, {
			principal: { kind: "person", person, name: "" },
		});
		if (opens) return false;
	}
	return true;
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
