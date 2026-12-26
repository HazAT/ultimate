// What a session's worker tells the server.
import { arr, int, method, obj, oneOf, Server, SessionId, type Static, str, ThingId } from "@earendil-works/pi-roam/v1";
import { Used } from "./contract.ts";
import { barPlugin } from "./plugin.ts";

/** By provider type (`""`: tools). `plan`: whether its login is a subscription; `""`: not known. */
export const ByProvider = arr(obj({ provider: str(), plan: oneOf("", "yes", "no"), used: Used }));
export type ByProvider = Static<typeof ByProvider>;

export const Said = obj({
	/** Everything the session ever used, so that a lost message costs nothing. */
	used: ByProvider,
	/** Output of the answers under way, by their text. */
	writing: int(),
	/** When it was added up. */
	at: int(),
});
export type Said = Static<typeof Said>;

export const Meter = barPlugin.remote("meter", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { say: method(Said) },
});

/** Model provider `thing` gave a session's agents an answer: how much of its plan is used now? */
export const Answered = barPlugin.remote("answered", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { answered: method(obj({ thing: ThingId }), obj({})) },
});
