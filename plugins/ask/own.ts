// What only this plugin's server and worker share.
import {
	arr,
	bool,
	int,
	method,
	obj,
	opt,
	PersonId,
	Server,
	Session,
	SessionId,
	str,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AskId, Picture } from "./contract.ts";
import { askPlugin } from "./plugin.ts";
import { Question } from "./questions.ts";
import { Mentions } from "./said.ts";

/** Session `session`'s questions, for its own worker. */
export const Asks = askPlugin.remote("asks", {
	version: 2, // what was written, to tell an answer from a message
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
		 * Somebody wrote to the agent of `conversation`, `said` by people: closes its questions to one of those, but none of
		 * @ultimate's. An answer with mentions looks like a message: `answers` of them were one, and close nothing. Answers what the agent has to know: those `closed` now, in its words, and those still `open`.
		 */
		wrote: method(
			obj({ conversation: ConversationKey, said: arr(obj({ person: PersonId, text: str(), mentions: bool() })) }),
			obj({ closed: arr(str()), open: arr(obj({ ask: AskId, gist: str() })), answers: int({ min: 0 }) }),
		),
	},
});

/** An answer whose words mention something, in words, and those mentions where they stand in them. */
export const AnswerGiven = obj({
	/** Left out: the main one. */
	conversation: opt(ConversationKey),
	id: str(),
	person: PersonId,
	name: str(),
	text: str(),
	mentions: Mentions,
});

/** Words for a conversation of `session` from the server alone. */
export const Notes = askPlugin.remote("notes", {
	version: 2, // answers with mentions
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		/** Gives the agent an answer whose words mention something, read for it as in a message; the same `id` once. */
		answer: method(AnswerGiven),
		/** Leaves words that start no run. */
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
