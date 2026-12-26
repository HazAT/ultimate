// For a plugin of the project itself, in a repository of its own: which chats with a specialist are about one of its things, and a
// new one about it. Such a
// plugin holds a copy of an older day: a change to what is in here is a new version that still serves the ones before (`evolve`, `accepts`).
import { arr, bool, method, obj, Server, SessionId, type Static, str, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { specialistsPlugin } from "./plugin.ts";

export const SUBJECT_MAX = 200;
/** What a chat is about, as the project calls it: a name of its own on one line, compared letter by letter. */
export const Subject = str({ min: 1, max: SUBJECT_MAX });

export const ChatsOf = obj({
	/** Its file's name, without the ending. */
	id: str(),
	/** As people read it. */
	name: str(),
	/** Whether the reader may start a chat with it now. */
	canStart: bool(),
	/** Those the reader may open that are about something, the newest first; archived ones too. */
	chats: arr(obj({ session: SessionId, subject: Subject })),
});
export type ChatsOf = Static<typeof ChatsOf>;

/** The specialists of `project`, as the signed-in person may know them. */
export const SpecialistChats = specialistsPlugin.remote("chats", {
	version: 1,
	params: { project: WorkspaceId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { specialists: arr(ChatsOf) },
	methods: {
		/** A new chat with `id` about `subject` in the caller's name, or their last one about it if nobody wrote in it yet. */
		start: method(obj({ id: str(), subject: Subject }), obj({ session: SessionId })),
	},
});
