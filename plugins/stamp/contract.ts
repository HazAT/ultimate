// The person's own switch, and what a session's worker asks the server at a send: whether the person wants it, and the
// kind of device a sign-in is.
import {
	bool,
	method,
	nul,
	obj,
	oneOf,
	opt,
	PersonId,
	Server,
	SignInId,
	type Static,
	union,
} from "@earendil-works/pi-roam/v1";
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

export const Device = oneOf("phone", "tablet", "computer");
export type Device = Static<typeof Device>;

/** For a session's worker alone: whether `person` wants it, and the kind of the sign-in they sent from. */
export const Sends = stampPlugin.remote("sends", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		of: method(obj({ person: PersonId, from: opt(SignInId) }), obj({ tell: bool(), device: union([Device, nul()]) })),
	},
});
