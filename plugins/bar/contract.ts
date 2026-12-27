// What the page reads: a project's numbers as the signed-in person may know them.
import {
	arr,
	bool,
	EpochMs,
	int,
	KindName,
	method,
	nul,
	num,
	obj,
	oneOf,
	Server,
	type Static,
	str,
	ThingId,
	union,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { barPlugin } from "./plugin.ts";

/** Tokens by kind, and their cost in dollars at list prices. */
export const Used = obj({ input: int(), output: int(), cacheRead: int(), cacheWrite: int(), cost: num() });
export type Used = Static<typeof Used>;

/** Of `project` (`""`: of everything), summed over the sessions the caller may open. */
export const Numbers = barPlugin.remote("numbers", {
	version: 1,
	params: { project: str() },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		/** By provider type (`""`: tools); `plan`: it runs on a subscription. */
		used: arr(obj({ provider: str(), plan: bool(), used: Used })),
		sessions: int(),
		/** Of them, those whose past could not be read. */
		unread: int(),
		/** Deleted sessions, whose share only owners get. */
		deleted: int(),
		agents: int(),
		/** Output tokens a second over the last 10 seconds: the last readings, oldest first. Empty while nothing runs. */
		history: arr(int()),
	},
	methods: {},
});

/**
 * One limit of a plan: the share used (1: all of it), whether it is reached, when it starts over (`NO_TIME`: not told).
 * `name` is "five_hour", "seven_day", "month", "3_hours" or "2_days", for some models alone with ":" and whose it is.
 */
export const Limit = obj({ name: str(), used: num(), reached: bool(), resetsAt: EpochMs });
export type Limit = Static<typeof Limit>;

/**
 * How the last question about a plan went: "told", "failed", or "closed", as Pi Roam hands out no sign-in of a provider
 * that has a configuration.
 */
export const Check = oneOf("told", "failed", "closed");

/** What a provider's service said last of its plan, and when (`NO_TIME`: nothing yet). */
export const Reading = obj({ thing: ThingId, plan: str(), at: EpochMs, check: Check, limits: arr(Limit) });
export type Reading = Static<typeof Reading>;

/**
 * How much is used of the plans that model providers of `workspace` are signed in to, for a person who may open them
 * there; one plan once, however many of them share its account. Claude Code's isn't here: its own plugin has it.
 */
export const Plans = barPlugin.remote("plans", {
	version: 1,
	params: { workspace: WorkspaceId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		plans: arr(
			obj({
				thing: ThingId,
				kind: KindName,
				name: str(),
				plan: str(),
				at: EpochMs,
				check: Check,
				limits: arr(Limit),
			}),
		),
	},
	methods: {},
});

export const Commit = obj({ id: str(), title: str(), at: EpochMs });
export type Commit = Static<typeof Commit>;

/** One state of Pi Roam's code. */
export const Code = obj({
	version: str(),
	/** The number of pi.dev's build; empty: a checkout, or npm's. */
	build: str(),
	/** Whether `commit` is one of Pi Roam's `main`. */
	main: bool(),
	/** The one it stands on, below what was put on top; `null`: not known. */
	commit: union([Commit, nul()]),
	/** The newest release before that commit, and how many commits ago it was. Empty: not known. */
	tag: str(),
	after: int(),
	patched: bool(),
	/** The newest of what was put on top, and how many there are; 0 of a build, which doesn't tell. */
	patches: arr(Commit),
	patchCount: int(),
});
export type Code = Static<typeof Code>;

/** Where plugins of this Pi come from: a folder, a repository or a package. */
export const PluginSource = obj({
	name: str(),
	/** Whether it is the one with this plugin. */
	ultimate: bool(),
	/** A tag's name, or a release of Ultimate's number. Empty: its plugins have several, or it goes by its commit. */
	version: str(),
	/** Whether it goes by commits at all. */
	git: bool(),
	/** The one that runs; `null`: not known. */
	commit: union([Commit, nul()]),
	/** Of a release of Ultimate: the commit it was made of. */
	madeOf: str(),
	/** Whether files ran along that weren't committed. */
	edited: bool(),
	/** The files in its folder that aren't committed now. */
	uncommitted: int(),
	/** Whether the folder has something newer than what runs. */
	waits: bool(),
	/** The folder's commit where another one runs. */
	next: union([Commit, nul()]),
	/** The newest that came since the one that runs, and how many did. */
	newer: arr(Commit),
	newerCount: int(),
	/** The plugins that fail on the server or the page. */
	failed: arr(str()),
});
export type PluginSource = Static<typeof PluginSource>;

/** What this Pi runs. `git`: Pi Roam's code is a checkout; `next`: what a restart would start instead; `uncommitted`: files there. */
export const Told = obj({
	roam: obj({ git: bool(), now: Code, next: union([Code, nul()]), uncommitted: int(), folder: str() }),
	sources: arr(PluginSource),
});
export type Told = Static<typeof Told>;

/** For owners only: names of folders and titles of commits may be private. */
export const Runs = barPlugin.remote("runs", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		/** `null`: nobody looked yet. */
		runs: union([Told, nul()]),
	},
	methods: {
		/** Looks again: files may have changed since the last load. */
		look: method(obj({})),
	},
});

/**
 * What is newer than the Pi Roam this Pi runs, as last seen (`at`; `NO_TIME`: never). `kind`: "checkout" of its source,
 * which goes by its `main`; "build" of pi.dev's, which goes by its stable channel; "other", which nobody asks about.
 */
export const RoamNews = obj({
	kind: oneOf("checkout", "build", "other"),
	at: EpochMs,
	/** The running build and the stable channel's newest; empty of a checkout. */
	build: str(),
	newestBuild: str(),
	/** The commit of `main` that runs, below what was put on top, and the newest one; `null`: not known. */
	running: union([Commit, nul()]),
	newest: union([Commit, nul()]),
	/** How many commits came since `running`, and the newest few of them; -1: not known. */
	count: int(),
	newer: arr(Commit),
});
export type RoamNews = Static<typeof RoamNews>;

/** A release of Ultimate, as its `release.json` lists it (`scripts/install/README.md`). */
export const Release = obj({ version: str(), asOf: str(), at: EpochMs, landings: int(), titles: arr(str()) });
export type Release = Static<typeof Release>;

/**
 * What is newer than the Ultimate this Pi runs, as last seen. `kind`: "release" goes by the branch its folder was
 * fetched from; "checkout" of the source, which is updated where it is made; "other", which nobody asks about.
 */
export const UltimateNews = obj({
	kind: oneOf("release", "checkout", "other"),
	at: EpochMs,
	/** The release that runs and the newest, by number; a release that has none by its commit. */
	version: str(),
	newest: str(),
	/** Whether the newest is another one than what runs. */
	behind: bool(),
	/** The releases since the one that runs, newest first, as far as the newest lists them. */
	releases: arr(Release),
	/** The builds of pi.dev's the newest release has patches for. */
	builds: arr(str()),
});
export type UltimateNews = Static<typeof UltimateNews>;

/**
 * What `ultimate update` wrote last (`scripts/install/README.md`): the step it is at, from what to what, and how it
 * ended; `outcome` is empty while it runs, and "cut" where its process ended without saying how. `at`: when it wrote it.
 */
export const Update = obj({
	step: str(),
	from: obj({ build: str(), commit: str() }),
	to: obj({ build: str(), commit: str() }),
	outcome: str(),
	summary: str(),
	at: EpochMs,
});
export type Update = Static<typeof Update>;

/** For owners only, as `Runs`. It asks at most every 6 hours while an owner holds it, and on `check`. */
export const Versions = barPlugin.remote("versions", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		/** When it asked last, whatever came of it (`NO_TIME`: never), and why that failed; empty: it didn't. */
		checkedAt: EpochMs,
		failed: str(),
		roam: union([RoamNews, nul()]),
		ultimate: union([UltimateNews, nul()]),
		/** `null`: no update was ever run here. */
		update: union([Update, nul()]),
	},
	methods: {
		/** Asks now, whenever it asked last. */
		check: method(obj({})),
	},
});
