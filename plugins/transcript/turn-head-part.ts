// The part above an agent's turn that `upstream/turn-head.patch` adds to Pi Roam: its name and types, copied from there, as the
// release we build against lacks it. Parts are found by name: without the patch nothing places ours. Once a release has the
// part, import it and delete this file.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { componentOf } from "@earendil-works/pi-roam/v1/web";

export type TurnHeadProps = {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	/** The entry the turn follows, none at the conversation's start. */
	readonly after: number | undefined;
};

export const TurnHead: Parameters<typeof componentOf<TurnHeadProps>>[0] = { name: "pi.transcript.turn-head" };
