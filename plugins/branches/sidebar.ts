// What a sidebar asks beside the branches themselves, as the signed-in person it is drawn for.
import { arr, method, obj, Server, SessionId, str } from "@earendil-works/pi-roam/v1";
import { branchesPlugin } from "./plugin.ts";

/** Of the sessions named, those the caller may open; any other is left out without a word. */
export const SessionsNow = branchesPlugin.remote("sessions-now", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	/** Names the set of sessions the caller may open, live or archived: another one, and `there` may answer something else. */
	state: { open: str() },
	methods: {
		/** Those there still are, live or archived: a branch outlives its session. */
		there: method(obj({ sessions: arr(SessionId, { max: 10_000 }) }), arr(SessionId)),
		/** Those whose agents wait for people's answers, whoever may give them. */
		asking: method(obj({ sessions: arr(SessionId, { max: 200 }) }), arr(SessionId)),
	},
});
