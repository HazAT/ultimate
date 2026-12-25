import { idOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useAction, useLinks, useMessages, useThing, useThings } from "@earendil-works/pi-roam/v1/web";
import { type Specialist, SpecialistsKind } from "./contract.ts";
import { messages } from "./messages.ts";

const NOTHING = [] as const;

/** Starts a chat with a specialist of `project` and goes there; without `start` for who may start none. */
export function useStart(project: WorkspaceId) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const list = useThings(project, { kind: SpecialistsKind });
	const row = list.kind === "ready" ? list.rows.findLast((each) => !each.hidden) : undefined;
	const hold = useThing(SpecialistsKind, project, row && idOf(SpecialistsKind, row), NOTHING);
	const use = hold.kind === "ready" ? hold.held.can.use : undefined;
	const action = useAction(use);
	const start =
		use &&
		(async (id: Specialist["id"]) => {
			const made = await action.run((ctx) => use.start({ id, called: t("newChat") }, ctx));
			if (made.kind === "done") links.open({ kind: "workspace", workspace: made.value.session });
		});
	return { start, action };
}
