import { arr, bool, map, obj, plugin, str, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";

// Each a person's own, on all their devices. Not `shellPlugin`'s, which is the page's alone.
const shell = plugin("ultimate.shell");

/** Two fingers may zoom the page. */
export const Zoom = shell.preference<boolean>("zoom", { version: 1, schema: bool(), default: false });

/** The project the page is in goes to the top of the sidebar (on-top.ts); off, all stand by name. */
export const OnTop = shell.preference<boolean>("on-top", { version: 1, schema: bool(), default: true });

/** A group of projects in the sidebar, by this person's own name. Projects are its ids, in the order they came. */
export type Group = { id: string; name: string; projects: WorkspaceId[] };

/** The groups of projects in the sidebar, in this person's order (project-groups.tsx). */
export const ProjectGroups = shell.preference<Group[]>("groups", {
	version: 1,
	schema: arr(obj({ id: str({ min: 1, max: 64 }), name: str({ min: 1, max: 200 }), projects: arr(WorkspaceId) })),
	default: [],
});

/** The order of the project's own plugins' things (apps-order.ts), by project; one without stands by name. */
export const AppsOrder = shell.preference<Record<string, ThingId[]>>("apps-order", {
	version: 1,
	schema: map(arr(ThingId)),
	default: {},
});
