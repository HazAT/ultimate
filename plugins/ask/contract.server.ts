// For other plugins' server code: a card in words, asking somebody to run a command or to read a note, and answering a
// question in the place of somebody who is away.
import {
	arr,
	type Ctx,
	method,
	obj,
	oneOf,
	opt,
	PersonId,
	type PiRoamPrincipal,
	type RequestId,
	SessionId,
	str,
	ThingId,
	union,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AskId } from "./contract.ts";
import { askPlugin } from "./plugin.ts";

export { type AskedCard, cardText } from "./words.ts";

/** Trusted: no caller is checked here. */
export const ToDos = askPlugin.local("to-dos", {
	version: 2, // notes
	params: {},
	members: {
		/**
		 * Asks `to` to run `command` in a terminal of their own, as an agent does with `ask_to_do`, but no agent hears of it:
		 * the card stands in their Inbox alone, and the caller follows the request. The same `call` again answers the same
		 * request. Refused, as "forbidden" or "invalid", where that person or `session`'s agents may not use that machine.
		 */
		ask: method(
			obj({
				session: SessionId,
				call: str({ min: 1, max: 200 }),
				title: str(),
				why: str(),
				command: str(),
				machine: ThingId,
				folder: str(),
				to: PersonId,
			}),
			obj({ request: str<RequestId>() }),
		),
		/**
		 * Puts a note into the Inbox of `to`, about `session`, as an agent does with `ask_to_do` and `note`, but no agent
		 * hears of it. The same `call` again answers the same request.
		 */
		note: method(
			obj({ session: SessionId, call: str({ min: 1, max: 200 }), title: str(), why: str(), to: PersonId }),
			obj({ request: str<RequestId>() }),
		),
	},
});

/** What a conversation still waits for people for: its open questions and to-dos, in a line each. Trusted: no caller is checked here. */
export const OpenAsks = askPlugin.local("open-asks", {
	version: 1,
	params: {},
	members: {
		of: method(
			obj({ session: SessionId, conversation: ConversationKey }),
			arr(obj({ kind: oneOf("question", "to-do"), text: str() })),
		),
	},
});

/** A person, by name. */
type Someone = { readonly person: PersonId; readonly name: string };

/**
 * Who answers in a person's place while they are away (`ultimate.goals`: the project's @ultimate, while they are
 * hands-off). A question that asks such a person, alone or beside others, goes to them as always, and the stand-in is told
 * of it too; the first one asked who has a stand-in is the one it answers for.
 */
export type StandIn = {
	/** Why `session`'s agent may not ask `people` now, as the fix it is told; `undefined`: it may. */
	holds(session: SessionId, people: readonly PersonId[], ctx: Ctx<PiRoamPrincipal>): Promise<string | undefined>;
	/** The session that answers `person`'s questions of `session` now, with its name; `undefined`: nobody does. */
	of(
		session: SessionId,
		person: PersonId,
		ctx: Ctx<PiRoamPrincipal>,
	): Promise<(Someone & { session: SessionId }) | undefined>;
	/** Tells the stand-in of `session`'s question `ask` to `person`, in `words`; refused where it can't. */
	tell(
		asked: {
			readonly session: SessionId;
			readonly place: string;
			readonly ask: AskId;
			readonly person: Someone;
			readonly words: string;
		},
		ctx: Ctx<PiRoamPrincipal>,
	): Promise<void>;
};

export const StandIns = askPlugin.registry<StandIn, StandIn | undefined>("stand-ins", {
	version: 2, // `holds`, and questions to several people
});

/** Trusted: no caller is checked here, but that `by` stands in for one of the people asked, now (`StandIns`). */
export const StoodIn = askPlugin.local("stood-in", {
	version: 1,
	params: {},
	members: {
		/**
		 * Answers question `ask` in the place of the person `by` stands in for among those it asks: one answer per question,
		 * in order, an option's label or words; an empty one skips it. Refused once it isn't open. Answers where it was asked,
		 * what, and in whose place.
		 */
		answer: method(
			obj({
				ask: AskId,
				by: obj({ session: SessionId, name: str() }),
				answers: arr(union([str(), arr(str(), { min: 1 })]), { min: 1, max: 20 }),
				note: opt(str({ max: 20_000 })),
			}),
			obj({ place: str(), gist: str(), name: str() }),
		),
	},
});
