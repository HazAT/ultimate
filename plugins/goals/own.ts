// What only this plugin's server and worker share.
import { method, obj, Server, SessionId } from "@earendil-works/pi-roam/v1";
import { goalsPlugin } from "./plugin.ts";

/** For a session's own worker: makes the project's Goals, or points them at this session, if it is @ultimate's. */
export const GoalsOf = goalsPlugin.remote("goals-of", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { open: method(obj({})) },
});
