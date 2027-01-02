// For other plugins' server code: automations a plugin keeps by a key of its own, and the looks a plugin runs itself.
import {
	bool,
	type Ctx,
	evolve,
	method,
	nul,
	obj,
	opt,
	type PiRoamPrincipal,
	SessionId,
	type Static,
	str,
	type TableItem,
	union,
} from "@earendil-works/pi-roam/v1";
import { Actor, ActorV1, Automation, AutomationId, AutomationV4, Name, NewsTo, Schedule, Text } from "./contract.ts";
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

/** Version 5: an agent may act for several people. */
const AutomationsV5 = evolve(AutomationsV4, (e) =>
	e
		.method("ensure", obj({ ...ENSURED, for: opt(Actor) }), Automation)
		.method("read", obj(Kept), union([Automation, nul()])),
);

/**
 * An automation that looks with the plugin's own code (`OwnLooks`) instead of sending its text: what it counts as news,
 * in words for people, and where news goes (`inbox` when left out). It needs a person in `for`, whom its cards reach.
 */
export const OwnLookInput = obj({ rule: str({ min: 1, max: 500 }), to: opt(NewsTo) });
export type OwnLookInput = Static<typeof OwnLookInput>;

/** Version 6: it may look with the plugin's own code. */
const AutomationsV6 = evolve(AutomationsV5, (e) =>
	e.method("ensure", obj({ ...ENSURED, for: opt(Actor), look: opt(OwnLookInput) }), Automation),
);

/**
 * Trusted: no caller is checked here. Name the person or agent you act for in `for`, and each fire checks that they may
 * still write to the session; without it the automation runs on the plugin's own right. Version 7: `wakes`.
 */
export const Automations = evolve(AutomationsV6, (e) =>
	/**
	 * Whether one that is on will send its text to `session`: at a time, or on another session's answer. One that looks
	 * sends only what it finds, and one on the context's fill only when it is full, so neither counts.
	 */
	e.addMethod("wakes", obj({ session: SessionId }), bool()),
);

/** One piece of news a plugin's look found: as a script's (`contract.ts`, `News`), `title` alone required. */
export type OwnNews = {
	readonly title: string;
	readonly text?: string;
	readonly url?: string;
	readonly asks?: boolean;
};

/**
 * What a plugin's look answers. `news`: they go where its `to` says. `line`: what the run did, for people, as "12 new names
 * went to Hex"; a run with a line and no news is an update that tells nobody, one with neither is "nothing new".
 * `failed`: why it could not, in words for people; failing for a day is told once in the Inbox of whom it runs for and to its session, and
 * the card goes once a look works. A failed look is tried again within the hour.
 */
export type OwnLooked = { readonly line: string; readonly news?: readonly OwnNews[] } | { readonly failed: string };

/**
 * A plugin's looks, contributed by its server code (`self.contribute(OwnLooks, { plugin, look })`, `plugin` the name it
 * gives `ensure`): `look` runs at each fire of each of its automations ensured with a `look`, `key` being the one it gave
 * `ensure`. It may take hours; a restart of the Pi, or a reload of the plugin, cuts it off, and it is asked again with the
 * same `fire`, so it can go on or answer from what it keeps. A pause doesn't stop one under way: read the automation
 * (`read`) to rest while it is paused; its answer then counts no more. A throw is a failure with its message.
 */
export type OwnLook = {
	readonly plugin: string;
	readonly look: (
		asked: { readonly key: string; readonly fire: number },
		ctx: Ctx<PiRoamPrincipal>,
	) => Promise<OwnLooked>;
};

/** By the plugin's name; a second one of a name is reported, and the first by contributor keeps it. */
export const OwnLooks = automationsPlugin.registry<OwnLook, ReadonlyMap<string, TableItem<OwnLook>>>("own-looks", {
	version: 1,
});
