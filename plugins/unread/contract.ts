// The tool's switch, and what a page shows of the answers marked as meant for its reader: theirs alone, as the server decides.
import {
	arr,
	bool,
	EpochMs,
	method,
	obj,
	Server,
	SessionId,
	type Static,
	str,
	unread,
	whileFollowed,
} from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { ReadAt, SessionSummary, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { unreadPlugin } from "./plugin.ts";

/** The tool, offered to the model by this name. */
export const MARK = "mark_for_people";

/** Whether agents may mark an answer: one seeded in Pi, a place overrides it. */
export const UnreadToolsKind = unreadPlugin.thing("tools", toolSwitches([MARK], "Unread"));

/** Whether "Mark everything as read" asks first: a person's own, on all their devices. */
export const AskFirst = unreadPlugin.preference<boolean>("ask-first", { version: 1, schema: bool(), default: true });

/** The sessions below a place with an answer their reader hasn't seen. */
export const UnreadSessions = unreadPlugin.selection("sessions", {
	kinds: [SessionWorkspace],
	depth: "below",
	where: unread(ReadAt, SessionSummary.field("answeredAt")),
	sort: [],
});

/** An answer an agent marked as meant for the reader, which they haven't seen. */
export const Marked = obj({
	id: str(),
	session: SessionId,
	/** The answer's time, as Pi Roam's read mark names an answer. */
	at: EpochMs,
	/** Why they should read it, in the agent's few words. */
	reason: str(),
});
export type Marked = Static<typeof Marked>;

/** For the signed-in person: of the sessions they may open and that aren't archived; no word of any other. */
export const UnreadNow = unreadPlugin.remote("now", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	/** Oldest first. */
	state: { marked: whileFollowed(arr(Marked)) },
	methods: {
		/** They have seen these. One that isn't theirs is passed over. */
		seen: method(obj({ ids: arr(str(), { max: 100 }) })),
	},
});
