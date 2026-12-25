// What only this plugin's server and worker share.
import { arr, method, obj, opt, PersonId, Server, Session, SessionId, str } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AskId, Picture } from "./contract.ts";
import { askPlugin } from "./plugin.ts";
import { Question } from "./questions.ts";

/** Session `session`'s questions, for its own worker. */
export const Asks = askPlugin.remote("asks", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/** Asks people; the same `call` again answers the question it asked. */
		ask: method(
			obj({
				conversation: ConversationKey,
				call: str({ min: 1, max: 200 }),
				text: str(),
				questions: arr(Question, { min: 1, max: 20 }),
				pictures: arr(Picture, { max: 20 }),
				to: opt(arr(PersonId)),
			}),
			/** `to`: whom it was sent to, by name; `replaced`: how many of its open questions it took the place of. */
			obj({ ask: AskId, to: arr(str()), replaced: arr(str()) }),
		),
		/**
		 * Somebody wrote to the agent of `conversation`, `people` among them: closes its questions to one of those, but none
		 * of @ultimate's. Answers what the agent has to know: those `closed` now, in its words, and those still `open`.
		 */
		wrote: method(
			obj({ conversation: ConversationKey, people: arr(PersonId) }),
			obj({ closed: arr(str()), open: arr(obj({ ask: AskId, gist: str() })) }),
		),
	},
});

/** Leaves words in a conversation of `session` that start no run, for the server alone. */
export const Notes = askPlugin.remote("notes", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		leave: method(
			obj({
				conversation: ConversationKey,
				id: str(),
				text: str(),
				data: obj({ ask: AskId, how: str(), person: str(), name: str(), gist: str() }),
			}),
		),
	},
});
