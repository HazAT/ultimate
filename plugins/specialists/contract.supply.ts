// For a plugin of the project's own, also in a repository of its own: specialists it supplies to a project, each as a file in
// `.pi/specialists/` would say it. Its server code contributes them. Such a plugin holds a copy of an older day: a change to
// what is in here raises its version, and that plugin updates its copy.
import type { TableItem, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { specialistsPlugin } from "./plugin.ts";

/** One specialist for `project`: `name` as the file's name without `.md`, `text` the whole of what the file would hold. */
export type SuppliedSpecialist = {
	readonly project: WorkspaceId;
	readonly name: string;
	readonly text: string;
};

/** What each plugin supplies now, a list each, with the plugin it came from. On the server only. */
export const SuppliedSpecialists = specialistsPlugin.registry<
	readonly SuppliedSpecialist[],
	readonly TableItem<SuppliedSpecialist>[]
>("supplied", { version: 1 });
