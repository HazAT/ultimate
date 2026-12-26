// The part above an agent's turn that the patch turn-head (`upstream/README.md`) adds to Pi Roam: its name and types, copied from there, as the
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
/** The same part as Pi Roam has it after 1.12, which calls all the agent does from a message to its answer a run. */
export const RunHead: typeof TurnHead = { name: "pi.transcript.run-head" };
