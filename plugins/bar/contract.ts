// What the page reads: a project's numbers as the signed-in person may know them.
import { arr, bool, int, num, obj, Server, type Static, str } from "@earendil-works/pi-roam/v1";
import { barPlugin } from "./plugin.ts";

/** Tokens by kind, and their cost in dollars at list prices. */
export const Used = obj({ input: int(), output: int(), cacheRead: int(), cacheWrite: int(), cost: num() });
export type Used = Static<typeof Used>;

/** Of `project` (`""`: of everything), summed over the sessions the caller may open. */
export const Numbers = barPlugin.remote("numbers", {
	version: 1,
	params: { project: str() },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		/** By provider type (`""`: tools); `plan`: it runs on a subscription. */
		used: arr(obj({ provider: str(), plan: bool(), used: Used })),
		sessions: int(),
		/** Of them, those whose past could not be read. */
		unread: int(),
		/** Deleted sessions, whose share only owners get. */
		deleted: int(),
		agents: int(),
		/** Output tokens a second over the last 10 seconds: the last readings, oldest first. Empty while nothing runs. */
		history: arr(int()),
	},
	methods: {},
});
