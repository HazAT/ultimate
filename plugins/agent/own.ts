// What only this plugin's server and worker share.
import { arr, int, method, obj, Server, SessionId, str } from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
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

/** The tool that drafts a suggestion about Ultimate for its Discussions, offered to the model by this name. */
export const DRAFT = "draft_idea";

/** Feedback (`ultimate.agent.feedback`): whether @ultimate and the global one get `draft_idea`. One is seeded in Pi. */
export const FeedbackKind = agentPlugin.thing("feedback", toolSwitches([DRAFT], "Feedback"));

/** For a session's own worker: what Ultimate and Pi Roam call themselves, which only the server knows. */
export const Running = agentPlugin.remote("running", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/** `ultimate`: a release's number, or empty for a checkout; `roam`: Pi Roam's version. */
		versions: method(obj({}), obj({ ultimate: str(), roam: str() })),
	},
});
