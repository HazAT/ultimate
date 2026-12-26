// The things a place has, asked once on the server.
import {
	type Ctx,
	type KindName,
	type PiRoamPrincipal,
	ThingsList,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";

/**
 * The thing of `kind` in effect at `workspace`: the nearest there or above that isn't hidden there; with `from: "here"`,
 * one that lives there.
 */
export async function nearest(workspace: WorkspaceId, kind: KindName, from: "" | "here", root: Ctx<PiRoamPrincipal>) {
	// The list is sent only while followed: one look, then let go.
	const listed = await (await root.get(ThingsList, { workspace, kind, from })).list.watch(root);
	await listed.stop();
	// Nearest last; to who may show them again, as the server, the list names hidden ones too.
	return listed.value.rows.findLast((row) => !row.hidden);
}
