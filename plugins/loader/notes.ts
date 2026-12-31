// What the server and the worker share: a message about a load that is only news, left in @ultimate's chat without a run.
import { method, obj, Session, SessionId, str, unknown } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { loaderPlugin } from "./plugin.ts";

/**
 * Leaves the message `text`, drawn as `LoadProblemEntry` with `data`, in a conversation of session `session`, for the server
 * alone: one at rest reads it with its next request. The same `id` again leaves nothing more. Refused as "invalid" where the
 * session has no such conversation.
 */
export const Notes = loaderPlugin.remote("notes", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		leave: method(obj({ conversation: ConversationKey, id: str(), text: str(), data: unknown() })),
	},
});
