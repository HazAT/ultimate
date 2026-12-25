// What a sidebar shows of test runs, for the signed-in person it is drawn for.
import { EpochMs, map, obj, Server } from "@earendil-works/pi-roam/v1";
import { crewPlugin } from "./plugin.ts";

/** The sessions the caller may open that have a test run under way, each with when its oldest one started; no word of any other. */
export const TestsNow = crewPlugin.remote("tests-now", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { since: map(EpochMs) },
	methods: {},
});
