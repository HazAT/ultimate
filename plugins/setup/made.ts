// What an owner's own page says once they made a project there: that it is theirs, to be set up.
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { SetupNow } from "./contract.ts";

const NOTHING = [] as const;
const NONE = {};

type Added = { readonly kind: "thing" } | { readonly kind: "workspace"; readonly workspace: WorkspaceId };

/** For `AddThing`'s `onAdded` right in Pi: asks for a project made there. Of no effect for others than owners. */
export function useSetUpMade(): (added: Added) => Promise<void> {
	const hold = useHeld(SetupNow, NONE, NOTHING);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const { overlap } = useAction(held);
	return async (added) => {
		// Another kind of place is refused; the notes under the message box offer both by hand.
		if (added.kind === "workspace" && held !== undefined)
			await overlap((ctx) => held.plain.setUpProject({ project: added.workspace }, ctx));
	};
}
