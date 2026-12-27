// What only this plugin's server and worker share.
import { arr, bool, described, int, method, obj, oneOf, opt, Server, SessionId, str } from "@earendil-works/pi-roam/v1";
import { GlobalMemory } from "./contract.ts";
import { agentPlugin } from "./plugin.ts";

/** What the global @ultimate asks the overview for; nothing: a line a project. */
export const OverviewWanted = obj({
	project: opt(described(str({ min: 1, max: 200 }), "A project's name or id: that project whole")),
	show: opt(
		described(oneOf("runs", "waits", "failed"), "Only the sessions that work now, wait for people, or failed"),
	),
	all: opt(described(bool(), "Everything at once, every project whole")),
});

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
