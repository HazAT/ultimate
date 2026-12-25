// What a session's agent was told, for the tests: a Pi Roam after 1.12 sends its prompt to no reader of the chat, so it is read where the session runs.
import { arr, method, obj, plugin, Session, SessionId, str } from "@earendil-works/pi-roam/v1";

/** Of `session`'s main conversation, for the server alone: the sections of its prompt now, each with its key. */
export const Prompt = plugin("ultimate-test.prompt-probe").remote("prompt", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: { sections: method(obj({}), arr(obj({ key: str(), text: str() }))) },
});
