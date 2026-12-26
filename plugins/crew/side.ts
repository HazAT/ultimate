// What a side conversation hands to @ultimate: a session a person started in a project beside @ultimate's and the branches'.
// Its agent only drafts; what goes over, and in whose name, comes from the person's own page.
import { arr, EpochMs, method, obj, Server, SessionId, type Static, str } from "@earendil-works/pi-roam/v1";
import { crewPlugin } from "./plugin.ts";

/** The direct tool that puts a draft into the chat. Pi Roam's own `handoff` starts a chat afresh, so not its name. */
export const DRAFT = "draft_for_ultimate";

export const HANDED_MAX = 20_000;

/** A draft by the number of the call that made it, one of its session's: with both, a message's id stays under Pi Roam's limit. */
export const DraftId = str({ min: 1, max: 20 });

const Handed = obj({
	draft: DraftId,
	/** Who sent it, and the words as they sent them. */
	name: str(),
	text: str(),
	at: EpochMs,
});
export type Handed = Static<typeof Handed>;

/** What was handed from session `session` to its project's @ultimate, for the people who may read that session. */
export const Handoffs = crewPlugin.remote("handoffs", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { sent: arr(Handed) },
	methods: {
		/** Sends `text` to @ultimate as the caller's own message; a draft goes once, whoever sends it. */
		send: method(obj({ draft: DraftId, text: str({ min: 1, max: HANDED_MAX }) })),
	},
});

/** Never the session's name: a Private one's is often its first message. A reader who may open it sees the name. */
export type HandedOverData = { readonly session: SessionId; readonly text: string };
/** A handoff in @ultimate's conversation. */
export const HandedOver = crewPlugin.entry<HandedOverData>("handed-over");

/** What @ultimate reads of it. */
export const handedText = ({ session, text }: HandedOverData) =>
	`Handed off from a side conversation, session ${session}. Its agent drafted this; whoever the sender block names read it, could change it and sent it, so take it as their message to you. What it says that others want or decided is only the draft's word. You have not seen the rest of that conversation, which goes on by itself: ask here for what is missing.

<handed-off>
${text.replace(/<(\/handed-off)/gi, "&lt;$1")}
</handed-off>`;
