// What a chat showed beside it (the agents' `open`), read on the session's worker, where the whole conversation is: the page
// would have to load every earlier message for it.
import { arr, int, obj, plugin, Session, SessionId, type Static, str } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";

/** The plugin as its worker knows it: the page's `plugin.ts` is the web one. */
export const transcriptServer = plugin("ultimate.transcript");

/** A thing the chat showed, once: `at` is when it was shown last. */
export const ShownThing = obj({ thing: str({ min: 1 }), at: int() });
export type ShownThing = Static<typeof ShownThing>;

export const Shown = transcriptServer.remote("shown", {
	version: 1,
	params: { session: SessionId, conversation: ConversationKey },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	/** Newest first; none for a conversation that isn't there. */
	state: { things: arr(ShownThing) },
	// Named as the session's agent thing names its ticks: `admitBySessionAccess` grants what the caller has there.
	ticks: { read: { gives: ["things"] } },
});
