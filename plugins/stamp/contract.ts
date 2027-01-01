// The person's own switch, what a session's worker asks the server at a send (whether the person wants it, and the
// device a sign-in sends from), and what a page asks a session's worker: the line a stored message carries.
import {
	bool,
	int,
	method,
	nul,
	obj,
	oneOf,
	opt,
	PersonId,
	Server,
	Session,
	SessionId,
	SignInId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { stampPlugin } from "./plugin.ts";

/**
 * The key of the row in Preferences. Its value is kept in this plugin's own table, not in Pi Roam's preferences: those
 * only the person reads, and the worker has to know it at their send.
 */
export const Tell = stampPlugin.preference<boolean>("tell", { version: 1, schema: bool(), default: true });

/** The signed-in person's switch: on unless they turned it off. */
export const Mine = stampPlugin.remote("mine", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ person: PersonId }),
	state: { tell: bool() },
	methods: { set: method(obj({ tell: bool() })) },
});

export const Kind = oneOf("phone", "tablet", "computer");
export type Kind = Static<typeof Kind>;

/**
 * The device a sign-in sends from, each part `null` where it isn't known: its kind and its browser ("Chrome on Mac")
 * from the browser's `User-Agent`, its host name from the network (Tailscale's name of the device, the name DNS gives
 * its address, or this Pi's own machine).
 */
export const Device = obj({ kind: union([Kind, nul()]), host: union([str(), nul()]), browser: union([str(), nul()]) });
export type Device = Static<typeof Device>;

/** For a session's worker alone: whether `person` wants it, and the device of the sign-in they sent from. */
export const Sends = stampPlugin.remote("sends", {
	version: 2, // the whole device, not only its kind
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		of: method(obj({ person: PersonId, from: opt(SignInId) }), obj({ tell: bool(), device: union([Device, nul()]) })),
	},
});

/** What a line told the agent, as a message's tag shows it: how long it was quiet before ("11 h"), and the device. */
export const Told = obj({ idle: union([str(), nul()]), device: union([Device, nul()]) });
export type Told = Static<typeof Told>;

/** For everyone who may read the session: the line stored message `entry` carries, or `null` for none. */
export const Lines = stampPlugin.remote("lines", {
	version: 1,
	params: { session: SessionId, conversation: ConversationKey },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: { of: method(obj({ entry: int({ min: 1 }) }), union([Told, nul()])) },
	// Named as the session's agent thing names its ticks: `admitBySessionAccess` grants what the caller has there.
	ticks: { read: { gives: ["of"] } },
});
