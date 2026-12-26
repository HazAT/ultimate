// What Ultimate's Home reads of the setup. Data only: no server and no React import.
import { bool, lit, method, nul, obj, Server, type Static, str, union, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { setupPlugin } from "./plugin.ts";

/** Ultimate's Home, what the Pi's address opens. */
export const HomeApp = setupPlugin.app("home");

/** Pi Roam's own Home, whose own address leads to Ultimate's. */
export const PiRoamHomeApp = setupPlugin.app("pi-roam-home");

/** The model the setup chose for new sessions. `instead`: Claude Code's own pick, as its login doesn't list `WANTED`. */
export const Chosen = obj({ provider: str(), model: str(), instead: bool() });
export type Chosen = Static<typeof Chosen>;

/** For owners only. `null`: the setup chose none, a person did or nobody yet. */
export const SetupNow = setupPlugin.remote("now", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		chosen: union([Chosen, nul()]),
		/** The model it chose for Ultimate's functions; `none`: that provider has no small one. */
		small: union([Chosen, lit("none"), nul()]),
	},
	methods: {
		/** Has a project the calling owner just made get its @ultimate and repository: Pi Roam tells no plugin who made one. */
		setUpProject: method(obj({ project: WorkspaceId })),
	},
});
