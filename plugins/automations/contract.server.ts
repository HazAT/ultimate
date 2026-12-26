// For other plugins' server code: automations a plugin keeps by a key of its own.
import { bool, evolve, method, nul, obj, opt, SessionId, str, union } from "@earendil-works/pi-roam/v1";
import { Actor, ActorV1, Automation, AutomationId, AutomationV4, Name, Schedule, Text } from "./contract.ts";
import { automationsPlugin } from "./plugin.ts";

/** The plugin's name and its own key: what makes one of its automations the same one. */
const Kept = { plugin: str({ min: 1, max: 128 }), key: str({ min: 1, max: 200 }) };

const ENSURED = {
	...Kept,
	/** The plugin's name as people read it. */
	title: str({ min: 1, max: 120 }),
	session: SessionId,
	name: Name,
	text: Text,
	schedule: Schedule,
	paused: opt(bool()),
};

const AutomationsV4 = automationsPlugin.local("automations", {
	version: 4, // where news goes, and how to sign in again
	params: {},
	members: {
		/**
		 * Makes the automation of this key, or brings it in line. An unchanged schedule keeps its next time, a paused one
		 * stays paused unless `paused` says otherwise, and one that is done stays done until its schedule changes. The
		 * session's project gets its list of automations if it has none.
		 */
		ensure: method(obj({ ...ENSURED, for: opt(ActorV1) }), AutomationV4),
		/** `null`: there is none. */
		read: method(obj(Kept), union([AutomationV4, nul()])),
		/** The session automation `automation` writes to, and the one whose answer it waits for; `null`: there is none. */
		reaches: method(
			obj({ automation: AutomationId }),
			union([obj({ writes: SessionId, waits: union([SessionId, nul()]) }), nul()]),
		),
		/** One that is gone is left. */
		pause: method(obj(Kept)),
		remove: method(obj(Kept)),
	},
});

/**
 * Trusted: no caller is checked here. Name the person or agent you act for in `for`, and each fire checks that they may
 * still write to the session; without it the automation runs on the plugin's own right. Version 5: an agent may act for
 * several people.
 */
export const Automations = evolve(AutomationsV4, (e) =>
	e
		.method("ensure", obj({ ...ENSURED, for: opt(Actor) }), Automation)
		.method("read", obj(Kept), union([Automation, nul()])),
);
