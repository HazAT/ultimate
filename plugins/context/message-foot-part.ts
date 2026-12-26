// The part under a stored message that the patch message-foot (`upstream/README.md`) adds to Pi Roam: its name and types, copied from there,
// as the release we build against lacks it. Parts are found by name: without the patch nothing places ours. Once a release has
// the part, import it and delete this file.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { componentOf } from "@earendil-works/pi-roam/v1/web";

export type MessageFootProps = {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly entry: number;
};

export const MessageFoot: Parameters<typeof componentOf<MessageFootProps>>[0] = { name: "pi.transcript.message-foot" };
