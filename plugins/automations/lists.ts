// Which list a session's automations are in: the one of its project, or of the place it is in without one.
import {
	type Ctx,
	idOf,
	invalid,
	type PiRoamPrincipal,
	type SessionId,
	ThingsList,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { type ScheduleId, ScheduleKind } from "./contract.ts";
import { automationsPlugin } from "./plugin.ts";

async function infoOf(workspace: WorkspaceId, root: Ctx<PiRoamPrincipal>) {
	return (await root.get(Workspace, { workspace })).info.value;
}

export async function nameOf(workspace: WorkspaceId, root: Ctx<PiRoamPrincipal>): Promise<string> {
	return (await infoOf(workspace, root)).name;
}

async function homeOf(session: SessionId, root: Ctx<PiRoamPrincipal>): Promise<WorkspaceId> {
	const { parent } = await infoOf(session, root);
	if (parent === null) throw invalid("args", `automations: ${session} is no session`);
	for (let at: WorkspaceId | null = parent; at !== null; ) {
		const info = await infoOf(at, root);
		if (info.kind === Project.name) return at;
		at = info.parent;
	}
	return parent;
}

async function listAt(workspace: WorkspaceId, root: Ctx<PiRoamPrincipal>): Promise<ScheduleId | undefined> {
	const things = await root.get(ThingsList, { workspace, kind: ScheduleKind.name, from: "here" });
	const listed = await things.list.watch(root);
	await listed.stop();
	const [row] = listed.value.rows;
	return row === undefined ? undefined : idOf(ScheduleKind, row);
}

/** The list for `session`; `null` when there is none and it isn't to be made. */
export async function listFor(
	session: SessionId,
	make: boolean,
	root: Ctx<PiRoamPrincipal>,
): Promise<ScheduleId | null> {
	const workspace = await homeOf(session, root);
	const known = await listAt(workspace, root);
	if (known !== undefined || !make) return known ?? null;
	const by = { kind: "plugin", plugin: automationsPlugin.name } as const;
	try {
		const args = { workspace, name: "Automations", input: {}, by };
		return (await makeThing(await root.get(Things, {}), ScheduleKind, args, root)).thing;
	} catch (error) {
		// A person made it at the same moment: one per place.
		const made = await listAt(workspace, root);
		if (made === undefined) throw error;
		return made;
	}
}
