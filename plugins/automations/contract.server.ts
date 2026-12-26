// For other plugins' server code: automations a plugin keeps by a key of its own.
import { bool, method, nul, obj, opt, SessionId, str, union } from "@earendil-works/pi-roam/v1";
import { Actor, Automation, AutomationId, Name, Schedule, Text } from "./contract.ts";
import { automationsPlugin } from "./plugin.ts";

/** The plugin's name and its own key: what makes one of its automations the same one. */
const Kept = { plugin: str({ min: 1, max: 128 }), key: str({ min: 1, max: 200 }) };

/**
 * Trusted: no caller is checked here. Name the person or agent you act for in `for`, and each fire checks that they may
 * still write to the session; without it the automation runs on the plugin's own right.
 */
export const Automations = automationsPlugin.local("automations", {
	version: 4, // where news goes, and how to sign in again
	params: {},
	members: {
		/**
		 * Makes the automation of this key, or brings it in line. An unchanged schedule keeps its next time, a paused one
		 * stays paused unless `paused` says otherwise, and one that is done stays done until its schedule changes. The
		 * session's project gets its list of automations if it has none.
		 */
		ensure: method(
			obj({
				...Kept,
				/** The plugin's name as people read it. */
				title: str({ min: 1, max: 120 }),
				session: SessionId,
				name: Name,
				text: Text,
				schedule: Schedule,
				for: opt(Actor),
				paused: opt(bool()),
			}),
			Automation,
		),
		/** `null`: there is none. */
		read: method(obj(Kept), union([Automation, nul()])),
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
