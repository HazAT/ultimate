// What only this plugin's server and worker share.
import { int, method, obj, Server, SessionId, str } from "@earendil-works/pi-roam/v1";
import { agentPlugin } from "./plugin.ts";

/** What is true now, for @ultimate's session `session` and its own worker. */
export const State = agentPlugin.remote("state", {
	version: 2, // a project's report to the global one
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		now: method(obj({}), str()),
		/** This Pi as a whole; for the global @ultimate alone. */
		overview: method(obj({}), str()),
		/** For a project's @ultimate: `message` to the global one, from its agent; `task` places it once. */
		report: method(obj({ message: str({ min: 1, max: 100_000 }), task: int() }), obj({ to: SessionId })),
	},
});
