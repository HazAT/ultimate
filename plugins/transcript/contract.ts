// What a chat showed beside it (the agents' `open`), read on the session's worker, where the whole conversation is: the page
// would have to load every earlier message for it.
import { arr, bool, int, method, obj, plugin, Session, SessionId, type Static, str } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";

/** The plugin as its worker knows it: the page's `plugin.ts` is the web one. */
export const transcriptServer = plugin("ultimate.transcript");

/** A thing the chat showed, once: `at` is when it was shown last. */
export const ShownThing = obj({ thing: str({ min: 1 }), at: int() });
export type ShownThing = Static<typeof ShownThing>;

export const Shown = transcriptServer.remote("shown", {
	version: 2, // what each reader put away
	params: { session: SessionId, conversation: ConversationKey },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	/** Newest first; none for a conversation that isn't there. */
	state: {
		things: arr(ShownThing),
		/** What the reader put away in this session: it leaves the strip for its group of put away things. */
		away: arr(str()),
	},
	methods: {
		/** Puts a thing away for the reader alone, or brings it back. Only a person has things put away. */
		putAway: method(obj({ thing: str({ min: 1, max: 100 }), away: bool() })),
	},
	// Named as the session's agent thing names its ticks: `admitBySessionAccess` grants what the caller has there. What a reader
	// sees is theirs to choose, so reading is enough to put something away.
	ticks: { read: { gives: ["things", "away", "putAway"] } },
});
