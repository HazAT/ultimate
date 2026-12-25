// What only this plugin's server and worker share.
import { method, obj, Server, SessionId, str } from "@earendil-works/pi-roam/v1";
import { agentPlugin } from "./plugin.ts";

/** What is true now, for @ultimate's session `session` and its own worker. */
export const State = agentPlugin.remote("state", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		now: method(obj({}), str()),
		/** This Pi as a whole; for the global @ultimate alone. */
		overview: method(obj({}), str()),
	},
});
