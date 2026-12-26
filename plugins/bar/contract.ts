// What the page reads: a project's numbers as the signed-in person may know them.
import {
	arr,
	bool,
	EpochMs,
	int,
	KindName,
	num,
	obj,
	oneOf,
	Server,
	type Static,
	str,
	ThingId,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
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

/**
 * One limit of a plan: the share used (1: all of it), whether it is reached, when it starts over (`NO_TIME`: not told).
 * `name` is "five_hour", "seven_day", "month", "3_hours" or "2_days", for some models alone with ":" and whose it is.
 */
export const Limit = obj({ name: str(), used: num(), reached: bool(), resetsAt: EpochMs });
export type Limit = Static<typeof Limit>;

/**
 * How the last question about a plan went: "told", "failed", or "closed", as Pi Roam hands out no sign-in of a provider
 * that has a configuration.
 */
export const Check = oneOf("told", "failed", "closed");

/** What a provider's service said last of its plan, and when (`NO_TIME`: nothing yet). */
export const Reading = obj({ thing: ThingId, plan: str(), at: EpochMs, check: Check, limits: arr(Limit) });
export type Reading = Static<typeof Reading>;

/**
 * How much is used of the plans that model providers of `workspace` are signed in to, for a person who may open them
 * there; one plan once, however many of them share its account. Claude Code's isn't here: its own plugin has it.
 */
export const Plans = barPlugin.remote("plans", {
	version: 1,
	params: { workspace: WorkspaceId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		plans: arr(
			obj({
				thing: ThingId,
				kind: KindName,
				name: str(),
				plan: str(),
				at: EpochMs,
				check: Check,
				limits: arr(Limit),
			}),
		),
	},
	methods: {},
});
