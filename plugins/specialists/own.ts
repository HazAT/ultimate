// What only this plugin's server and worker share.
import {
	EpochMs,
	int,
	lit,
	method,
	nul,
	obj,
	oneOf,
	opt,
	Server,
	Session,
	SessionId,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { Subject } from "./contract.chats.ts";
import { specialistsPlugin } from "./plugin.ts";

/** Sets what the specialist's chat `session` is about, for its own worker; others read it with `ChatSubject` (`contract.subject.ts`). */
export const SubjectOf = specialistsPlugin.remote("subject-of", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { subject: union([Subject, nul()]) },
	methods: { set: method(obj({ subject: Subject })) },
});

/** As much of an answer as the asking chat is told. */
export const SAID_MAX = 20_000;

const Ended = {
	kind: lit("ended"),
	end: oneOf("answered", "asks", "failed", "stopped", "unclear"),
	said: str(),
	cut: opt(lit(true)),
	shared: opt(lit(true)),
	at: EpochMs,
	/** Of `asks`: the answer that asked, and the cards it raised (their ids between spaces), whose answer is followed next. */
	entry: opt(int()),
	card: opt(str()),
};
const Looked = union([
	obj({ kind: lit("none") }),
	obj({ kind: lit("open"), step: oneOf("queued", "placed") }),
	obj(Ended),
	/** Somebody wrote in the chat before the card was answered. */
	obj({ kind: lit("talked") }),
]);

/** What became of a question to chat `session`, on its own process, for the server alone (`../shared/answer-of.ts`). */
export const AnswerOf = specialistsPlugin.remote("answer-of", {
	version: 2, // what follows a question to people
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		/** Answers once the input `request` stands otherwise than `known`, or after a while. */
		look: method(
			obj({ conversation: ConversationKey, request: str(), known: union([oneOf("queued", "placed"), nul()]) }),
			Looked,
		),
		/**
		 * What became of the answer to `card`, which the answer `after` raised (`./reply.ts`); `none`: a newer question to this
		 * chat came first and takes over. Answers once it stands otherwise than `known`, or after a while.
		 */
		after: method(
			obj({
				conversation: ConversationKey,
				after: int(),
				card: str(),
				known: union([oneOf("queued", "placed"), nul()]),
			}),
			Looked,
		),
	},
});
