// The test runs of a chat while they run: what everybody who may read the chat sees of them, and how a person stops one.
import {
	arr,
	type Brand,
	bool,
	EpochMs,
	int,
	method,
	obj,
	Server,
	SessionId,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { crewPlugin } from "./plugin.ts";

export type RunId = Brand<string, "ultimate.crew.run">;
export const RunId = str<RunId>({ min: 1, max: 100 });

const RunningTest = obj({
	run: RunId,
	command: str(),
	/** After how many seconds it is stopped. */
	limit: int(),
	since: EpochMs,
	/** Its result is on its way to the chat. */
	ended: bool(),
});
export type RunningTest = Static<typeof RunningTest>;

export const RunningTests = crewPlugin.remote("running-tests", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		/** In the order they started. */
		tests: arr(RunningTest),
		mayStop: bool(),
	},
	methods: {
		/** Ends one with all it started, for who may stop the session's agent; that is told who did. */
		stop: method(obj({ run: RunId })),
	},
});

/** What a page tells itself as it draws a test's result, with the test's log: its row under way then goes in that very moment. */
export const RESULT_DRAWN = crewPlugin.id("result-drawn");

/** Held only while somebody looks at it. */
export const TestOutput = crewPlugin.remote("test-output", {
	version: 1,
	params: { session: SessionId, run: RunId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		/** The end of what it printed so far. */
		tail: str(),
	},
	methods: {},
});
