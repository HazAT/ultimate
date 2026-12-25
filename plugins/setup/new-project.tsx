// The form for a new project, on Home and in Ultimate's greeting: once made, it is set up and its @ultimate opens.
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { AddThing, useLinks } from "@earendil-works/pi-roam/v1/web";
import { HomeApp } from "./contract.ts";
import { useSetUpMade } from "./made.ts";

export function NewProjectForm({ pi, onClose }: { readonly pi: WorkspaceId; readonly onClose: () => void }) {
	const setUp = useSetUpMade();
	const links = useLinks();
	return (
		<AddThing
			onAdded={(added) => {
				onClose();
				// Asked first: opening it leaves this page. Home waits for its @ultimate.
				void setUp(added).then(() => {
					if (added.kind === "workspace")
						links.open({ kind: "workspace", workspace: added.workspace }, { kind: "app", app: HomeApp });
				});
			}}
			onClose={onClose}
			start={{ kind: Project.name }}
			workspace={pi}
		/>
	);
}
