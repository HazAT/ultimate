// The skills of a project with @ultimate: its own alone, not those of the home folder. It is Pi Roam's own setting, made at
// the project, so its Settings show it and people change it there.
import { idOf, ThingsList, type WorkspaceId, withTicks } from "@earendil-works/pi-roam/v1";
import { SkillsKind } from "@earendil-works/pi-roam/v1/prompt";
import { makeThing, ThingKinds, Things, thingIdFor } from "@earendil-works/pi-roam/v1/server";
import { setupPlugin } from "./plugin.ts";
import type { Host, Root } from "./steps.ts";

/** What this makes keeps its id by, so that an undo finds it. */
const keyOf = (project: WorkspaceId) => `${setupPlugin.name}:${project}`;

/** Whether it is settled for `project`: made now, or left to what somebody set there. */
export async function ownSkills(project: WorkspaceId, host: Host, root: Root): Promise<boolean> {
	const things = await root.get(Things, {});
	const [state] = await things.archivedOf({ workspaces: [project] }, root);
	// Later, once it is restored, or once Pi Roam's part for skills runs.
	if (state?.archived !== false || !(await host.registry(ThingKinds, root)).value.has(SkillsKind.name)) return false;
	const { list } = await root.get(ThingsList, { workspace: project, kind: SkillsKind.name, from: "" });
	const watch = await list.watch(root);
	await watch.stop();
	const row = watch.value.rows.at(-1);
	const thing = row && idOf(SkillsKind, row);
	// None apply there, or the project has its own setting.
	if (row === undefined || thing === undefined || row.hidden || row.from === null) return true;
	const above = withTicks(await root.get(SkillsKind.contract, { workspace: project, thing }), "read")!;
	const input = { user: false, project: above.project.value };
	const by = { kind: "plugin", plugin: setupPlugin.name } as const;
	await makeThing(things, SkillsKind, { workspace: project, name: "Skills", input, by, key: keyOf(project) }, root);
	return true;
}

/** Takes back what `ownSkills` made, unless somebody changed it. */
export async function dropSkills(project: WorkspaceId, root: Root): Promise<void> {
	const things = await root.get(Things, {});
	const thing = thingIdFor(await things.pi({}, root), SkillsKind, keyOf(project));
	if ((await things.kindOf({ thing }, root)) === null) return;
	const now = withTicks(await root.get(SkillsKind.contract, { workspace: project, thing }), "read")!;
	if (!now.user.value && now.project.value) await things.remove({ thing }, root);
}
