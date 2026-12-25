// The things a place has, asked once on the server.
import {
	type Ctx,
	type KindName,
	type PiRoamPrincipal,
	ThingsList,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";

/** The nearest thing of `kind` seen from `workspace`; with `from: "here"`, one that lives there. */
export async function nearest(workspace: WorkspaceId, kind: KindName, from: "" | "here", root: Ctx<PiRoamPrincipal>) {
	const listed = await (await root.get(ThingsList, { workspace, kind, from })).list.watch(root);
	await listed.stop();
	return listed.value.rows.at(-1);
}
