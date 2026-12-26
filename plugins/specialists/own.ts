// What only this plugin's server and worker share.
import { method, nul, obj, Server, SessionId, union } from "@earendil-works/pi-roam/v1";
import { Subject } from "./contract.chats.ts";
import { specialistsPlugin } from "./plugin.ts";

/** What the specialist's chat `session` is about, for its own worker. */
export const SubjectOf = specialistsPlugin.remote("subject-of", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { subject: union([Subject, nul()]) },
	methods: { set: method(obj({ subject: Subject })) },
});
