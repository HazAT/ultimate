// What only this plugin's server and worker share.
import {
	arr,
	bool,
	EpochMs,
	int,
	method,
	nul,
	obj,
	oneOf,
	opt,
	PersonId,
	type RequestId,
	Server,
	Session,
	SessionId,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AutomationId, Fullness, ScheduleId } from "./contract.ts";
import { automationsPlugin } from "./plugin.ts";

/** For a session's own agents: the list of the project the session is in, made first when there is none and `make`. */
export const ListOf = automationsPlugin.remote("list-of", {
	version: 4, // who answered a question
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		open: method(obj({ make: bool() }), union([ScheduleId, nul()])),
		/** Who answered a question of Pi Roam's own; refused if nobody can say. Only for workers of the code before `AskedBy`. */
		answerers: method(obj({ request: str<RequestId>() }), arr(PersonId)),
		/** Gives @ultimate its nudge to compact, if this session is one and has none yet. */
		nudge: method(obj({})),
		/** How full the context of its main conversation is now. */
		measured: method(Fullness),
	},
});

/** For a session's own agents: whose word stands behind one of their tool calls, read by the server. */
export const AskedBy = automationsPlugin.remote("asked-by", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/**
		 * Of tool call `task` of `conversation`: `asker` lends the run its rights, `also` only limit it (`shared/asked.ts`,
		 * `askersOf`). Refused if nobody can say who answered a question of Pi Roam's own among it.
		 */
		askers: method(
			obj({ conversation: ConversationKey, task: int() }),
			obj({ asker: opt(PersonId), also: opt(arr(PersonId)) }),
		),
	},
});

/** On @ultimate's own worker, for the server alone: has it look back and compact by itself. */
export const BySelf = automationsPlugin.remote("by-self", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		/**
		 * Sends it to the main conversation if that is at rest, its newest request is the one of `askedAt`, and it is not
		 * yet `until`. `busy`: it works, or is being compacted. The same `id` again sends nothing more.
		 */
		send: method(
			obj({ automation: AutomationId, id: str(), askedAt: EpochMs, until: EpochMs }),
			oneOf("sent", "busy", "over"),
		),
	},
});

/** On the worker of the session an automation sends to, for the server alone: has the news it found judged by a model. */
export const Judging = automationsPlugin.remote("judging", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		/** What the model answered, or why there is no answer. */
		judge: method(obj({ question: str(), news: str() }), union([obj({ said: str() }), obj({ why: str() })])),
	},
});
