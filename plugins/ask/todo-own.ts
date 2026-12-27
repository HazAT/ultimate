// What only this plugin's server and worker share about what people are asked to do.
import { arr, bool, method, obj, opt, PersonId, Server, SessionId, str, ThingId } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { askPlugin } from "./plugin.ts";
import { Sees, TodoId } from "./todo.ts";

/** The longest command: a longer one belongs into a file, which people can read in peace. */
export const COMMAND_MAX = 4_000;

/** The chats an agent names in words: its project's @ultimate, and the one above all projects. */
export const CHATS = { project: "@ultimate", global: "global" } as const;

/** What session `session` asks people to do, for its own worker. */
export const Todos = askPlugin.remote("todos", {
	version: 3, // a note, whose end wakes nobody
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/** Asks people; the same `call` again answers what it asked. */
		ask: method(
			obj({
				conversation: ConversationKey,
				call: str({ min: 1, max: 200 }),
				title: str(),
				why: str(),
				run: opt(obj({ command: str(), machine: ThingId, folder: str(), sees: Sees })),
				/** `chat`: a session's id, or one of `CHATS`. */
				message: opt(obj({ text: str(), chat: str() })),
				to: opt(arr(PersonId)),
				/** Only for people to read or do: its end wakes nobody. */
				note: opt(bool()),
			}),
			/** `to`: whom it was sent to, by name; `where`: the machine's name. */
			obj({ todo: TodoId, to: arr(str()), where: str() }),
		),
		/** What `conversation` asked for and hasn't ended; `by`: who runs it now, if anybody. */
		open: method(obj({ conversation: ConversationKey }), arr(obj({ todo: TodoId, title: str(), by: str() }))),
		/** People said this in this session: ends what they were asked to say here. */
		said: method(obj({ said: arr(obj({ person: PersonId, text: str() })) })),
		/** How one of this session's stands, in the agent's words, with its terminal where the agent gets that. */
		look: method(obj({ todo: TodoId }), obj({ text: str() })),
	},
});
