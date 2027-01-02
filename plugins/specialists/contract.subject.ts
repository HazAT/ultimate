// For other plugins' workers, also in a repository of their own: what the specialist's chat they run in is about. Read only.
// Such a plugin holds a copy of an older day: a change to what is in here raises its version, and that plugin updates its copy.
import { nul, obj, Server, SessionId, union } from "@earendil-works/pi-roam/v1";
import { Subject } from "./contract.chats.ts";
import { specialistsPlugin } from "./plugin.ts";

/** What chat `session` is about; `null`: nothing, or it is no specialist's chat. For a worker of that very session. */
export const ChatSubject = specialistsPlugin.remote("subject", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { subject: union([Subject, nul()]) },
});
