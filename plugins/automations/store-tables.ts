// The store's tables: the automations, each version of their rows that is still read, and the cards under way.
import {
	type ColumnsOf,
	EpochMs,
	epochOf,
	evolveTable,
	int,
	json,
	nul,
	obj,
	opt,
	type RequestId,
	type RowOf,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import {
	AutomationId,
	By,
	ByV1,
	Fullness,
	FullnessV1,
	Last,
	NewsTo,
	type Problem,
	ScheduleId,
	type State,
} from "./contract.ts";
import { automationsPlugin } from "./plugin.ts";
import { Schedule, ScheduleV1 } from "./schedule.ts";

/** An index column is never optional: the last instant there is, and no session. */
export const NEVER = epochOf(8_640_000_000_000_000);
export const NONE = "" as SessionId;

export const RowsV1 = automationsPlugin.table("automations", {
	version: 1,
	columns: {
		automation: AutomationId,
		list: ScheduleId,
		/** What makes it the same one when it is made again: a tool call, or a plugin's own key. */
		key: str(),
		session: SessionId,
		sessionName: str(),
		name: str(),
		text: str(),
		schedule: json(ScheduleV1, { version: 1 }),
		state: str<State>(),
		problem: str<Problem>(),
		/** `NEVER` while no clock says it. A bar's: when @ultimate compacts by itself. */
		nextAt: EpochMs,
		/** The session whose answer it waits for, and its newest answer's time when it began to; else `NONE`. */
		watched: SessionId,
		waiting: int(),
		seen: EpochMs,
		/** Its fires so far: a fire's number is part of its message's request id. */
		fires: int(),
		/** The newest fire a pause called off: up to it, none is sent any more. */
		calledOff: int(),
		/** 0 before the first. */
		sentAt: EpochMs,
		madeBy: json(ByV1, { version: 1 }),
		setBy: json(ByV1, { version: 1 }),
		madeAt: EpochMs,
	},
	key: ["automation"],
	indexes: {
		by_list: ["list", "automation"],
		by_key: ["key", "automation"],
		by_session: ["session", "automation"],
		by_watched: ["watched", "automation"],
		by_waiting: ["waiting", "automation"],
		by_next: ["nextAt", "automation"],
	},
});
/** Version 2: those that watch how full their session's context is, and the one that shows a bar instead of sending. */
export const RowsV2 = evolveTable(RowsV1, (t) =>
	t
		.json("schedule", json(Schedule, { version: 2, migrate: (old) => old as Schedule }))
		.add("bar", int({ default: 0 }))
		/** 1 while its hint shows. */
		.add("shown", int({ default: 0 }))
		/** 0 once its line was passed, until the context has fallen well below it. */
		.add("armed", int({ default: 1 }))
		/** What was measured last; `null`: nothing yet. */
		.add("fullness", opt(json(FullnessV1, { version: 1 }))),
);
/** Version 3: with what was measured, when the newest request was sent, from which the cache's hour counts. */
export const RowsV3 = evolveTable(RowsV2, (t) =>
	t.json("fullness", json(Fullness, { version: 2, migrate: (old) => ({ ...(old as Fullness), askedAt: null }) })),
);
const LOOK = { script: str(), rule: str(), question: union([str(), nul()]) };
/** A look as version 4 stored it: never to be changed. */
const StoredLookV1 = obj(LOOK);
const LOOK_V2 = {
	...LOOK,
	to: NewsTo,
	signIn: union([obj({ title: str(), why: str(), command: str() }), nul()]),
};
/** A look as version 5 stored it: never to be changed. */
const StoredLookV2 = obj(LOOK_V2);
/**
 * A look as it is stored: without the bounds the wire has. `plugin`: the plugin whose own code looks, with its key, and
 * `script` is empty; `null`: the script looks.
 */
const StoredLook = obj({ ...LOOK_V2, plugin: union([obj({ name: str(), key: str() }), nul()]) });
export type StoredLook = Static<typeof StoredLook>;
/** Version 4: those that look with a script before they send anything. */
export const RowsV4 = evolveTable(RowsV3, (t) =>
	t
		.add("look", opt(json(StoredLookV1, { version: 1 })))
		/** The newest fire whose news a pause called off. */
		.add("newsOff", int({ default: 0 }))
		/** What its script answered as seen, as JSON; empty: nothing yet. */
		.add("known", str({ default: "" }))
		/** Its newest run, in short. */
		.add("last", opt(json(Last, { version: 1 })))
		/** The newest that found something, in short. */
		.add("lastNews", opt(json(Last, { version: 1 })))
		/** How many looks failed since the last that didn't. */
		.add("failures", int({ default: 0 }))
		/** Counts whatever changes in its runs. */
		.add("changes", int({ default: 0 }))
		/** When news came last, or it was made or given another script. */
		.add("quietSince", int({ default: 0 }))
		/** When people were asked whether it is still needed; 0: not since there was news. */
		.add("neededAskedAt", int({ default: 0 })),
);
/** Version 5: those whose news goes to a person's Inbox. All there were before wake their agent. */
export const RowsV5 = evolveTable(RowsV4, (t) =>
	t
		.json(
			"look",
			json(StoredLookV2, {
				version: 2, // where news goes, and how to sign in again
				migrate: (old) => ({ ...(old as Static<typeof StoredLookV1>), to: "agent" as const, signIn: null }),
			}),
		)
		/** The fire whose failure a person was told of; below 0, it was a sign-in that is gone. 0: none since a look went well. */
		.add("told", int({ default: 0 })),
);
const behind = () => json(By, { version: 2, migrate: (old) => old as By }); // the others an agent acts for
/** Version 6: with everybody whose word stood behind the run that made or set it. */
export const RowsV6 = evolveTable(RowsV5, (t) => t.json("madeBy", behind()).json("setBy", behind()));
/** Version 7: those that look with a plugin's own code. */
export const Rows = evolveTable(RowsV6, (t) =>
	t.json(
		"look",
		json(StoredLook, {
			version: 3, // a plugin's own look
			// A cell is read as it was written: one of version 1 may still be there.
			migrate: (old, from) => ({
				...(from === 1
					? { ...(old as Static<typeof StoredLookV1>), to: "agent" as const, signIn: null }
					: (old as Static<typeof StoredLookV2>)),
				plugin: null,
			}),
		}),
	),
);
export type Row = RowOf<ColumnsOf<typeof Rows>>;

/** The cards under way: the request of each, so that one is found again after a crash. */
export const Cards = automationsPlugin.table("cards", {
	version: 1,
	columns: { call: str(), /** Empty while it is being raised. */ request: str<RequestId | "">() },
	key: ["call"],
});
