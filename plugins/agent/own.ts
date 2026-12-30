// What only this plugin's server and worker share.
import { arr, int, method, obj, Server, SessionId, str } from "@earendil-works/pi-roam/v1";
import { GlobalMemory, OverviewWanted } from "./contract.ts";
import { agentPlugin } from "./plugin.ts";

/** What is true now, for @ultimate's session `session` and its own worker. */
export const State = agentPlugin.remote("state", {
	version: 3, // the owners' taste for a project's @ultimate
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		now: method(obj({}), str()),
		/** This Pi as a whole, or the part asked for; for the global @ultimate alone. Older workers ask with `{}`. */
		overview: method(OverviewWanted, str()),
		/** For a project's @ultimate: `message` to the global one, from its agent; `task` places it once. */
		report: method(obj({ message: str({ min: 1, max: 100_000 }), task: int() }), obj({ to: SessionId })),
		/** For a project's @ultimate: the global one's memories of kind `taste`. */
		taste: method(obj({}), arr(GlobalMemory)),
	},
});
