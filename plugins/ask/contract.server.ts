// For other plugins' server code: a card in words, and asking somebody to run a command or to read a note.
import { method, obj, PersonId, type RequestId, SessionId, str, ThingId } from "@earendil-works/pi-roam/v1";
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
