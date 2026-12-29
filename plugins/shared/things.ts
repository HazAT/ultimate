// The things a place has, asked once on the server.
import {
	type Ctx,
	type KindName,
	type PiRoamPrincipal,
	ThingsList,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";

/**
 * The things of `kind` at `workspace`, the nearest last; with `from: "here"`, those that live there. To who may show
 * them again, as the server, the list names hidden ones too.
 */
export async function thingsAt(workspace: WorkspaceId, kind: KindName, from: "" | "here", root: Ctx<PiRoamPrincipal>) {
	// The list is sent only while followed: one look, then let go.
	const listed = await (await root.get(ThingsList, { workspace, kind, from })).list.watch(root);
	await listed.stop();
	return listed.value.rows;
}

/** The thing of `kind` living in `workspace`, hidden there or not. */
export async function thingIn(workspace: WorkspaceId, kind: KindName, root: Ctx<PiRoamPrincipal>) {
	return (await thingsAt(workspace, kind, "here", root))[0];
}

/**
 * The thing of `kind` in effect at `workspace`: the nearest there or above that isn't hidden there; with `from: "here"`,
 * one that lives there.
 */
export async function nearest(workspace: WorkspaceId, kind: KindName, from: "" | "here", root: Ctx<PiRoamPrincipal>) {
	return (await thingsAt(workspace, kind, from, root)).findLast((row) => !row.hidden);
}
