// The message a failed load ends with, and what an owner's page reads of a load. Data only, for any host.
import { arr, EpochMs, int, nul, obj, oneOf, Server, type Static, str, union } from "@earendil-works/pi-roam/v1";
import { loaderPlugin } from "./plugin.ts";

export type LoadProblem = {
	/**
	 * `waiting`: nothing was loaded, the old code runs. `restart`: plugins may run with older packages until one. `loaded`:
	 * all of it runs.
	 */
	readonly kind: "failed" | "waiting" | "restart" | "loaded";
	readonly commit: string;
	/** The landings the load brought, by title and hash, where this is the first word of that load. */
	readonly landed?: string;
	/** What failed where, as Pi Roam says it. */
	readonly lines: string;
	/** The sessions the load cut off. `alone`: nothing else happened, and there is nothing to repair. */
	readonly cut?: { readonly sessions: CutSession[]; readonly alone: boolean };
};

/**
 * A session that lost its connection; both empty: not everybody who reads the message may open it. `project`: the name of
 * the project it is in, where that is another than the reader's.
 */
export type CutSession = { readonly session: string; readonly title: string; readonly project?: string };

/** The input that tells @ultimate that what landed doesn't run as it should. */
export const LoadProblemEntry = loaderPlugin.entry<LoadProblem>("problem");

/**
 * The newest load of what landed: `coming` (landed, about to load, `waits` says for what), `loading`, then `loaded` or
 * `failed` at `at` (`NO_TIME` before). `since`: when it was first seen. `commits`: the newest of those it brings, by
 * short hash and title, of `count`; `plugins`: whose files changed; `failed` and `lines`: what fails since, and why.
 * `step`: what the load does now, `""` while it doesn't run: installing its npm packages, copying the stored data, or Pi
 * Roam's apply; `done`: how much of that step is done, in percent, `-1` where nobody can say.
 */
export const Reload = obj({
	state: oneOf("coming", "loading", "loaded", "failed"),
	since: EpochMs,
	at: EpochMs,
	commits: arr(obj({ commit: str(), title: str() })),
	count: int(),
	plugins: arr(str()),
	waits: str(),
	failed: arr(str()),
	lines: str(),
	step: oneOf("", "packages", "copy", "apply"),
	done: int(),
});
export type Reload = Static<typeof Reload>;

/** For owners only, as the bar's `Runs`: titles of commits and names of plugins may be private. Kept in the server's memory. */
export const Reloads = loaderPlugin.remote("reloads", {
	version: 2, // the step of a load under way
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		/** `null`: nothing was loaded since the server started. */
		reload: union([Reload, nul()]),
	},
	methods: {},
});
