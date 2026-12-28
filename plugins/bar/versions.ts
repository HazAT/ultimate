// What is newer than the code this Pi runs: Pi Roam's `main` for a checkout of it, pi.dev's stable channel for its
// build, and the branch a release of Ultimate was fetched from. It asks when an owner holds it and the last time is 6
// hours ago, again every 6 hours while one does, and when one asks. Nothing about this Pi is sent: commits come into a
// cache of its own in the Pi's state folder, without their files (`plugins/bar/README.md`), and nobody's checkout is
// touched. What `ultimate update` writes of itself is read every 30 seconds, and every 5 while it runs.
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
	BACKGROUND_CONTEXT,
	EpochMs,
	epochNow,
	type FacetHost,
	method,
	NO_TIME,
	nul,
	obj,
	type PiRoamPrincipal,
	reportError,
	sleep,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { admitOwner, PI_ROAM_CODE, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { ignoring, isMissing } from "../shared/errors.ts";
import { run } from "../shared/git.ts";
import { asked, between, codeAt, commitOf, headOf, releaseOf } from "./commits.ts";
import { type Commit, type Release, RoamNews, UltimateNews, Update, Versions } from "./contract.ts";
import { barPlugin } from "./plugin.ts";
import { BUILD, roamStarted } from "./runs.ts";

/** Between two checks while an owner holds it. */
const EVERY = 6 * 60 * 60_000;
/** Between two looks at an update that runs. */
const UPDATING = 5_000;
/** Between two looks at the journal otherwise, to see an update start. */
const JOURNAL = 30_000;
/** For all of one check. */
const PATIENCE = 120_000;
/** How many of Pi Roam's commits come into the cache: what came since a build older than that isn't counted. */
const DEPTH = 300;
const NAMED = 5;
const PI_ROAM = "https://github.com/earendil-works/pi.git";
/** pi.dev's channel; `PI_INSTALLER_DL_BASE` points its installer and this at another, for tests. */
const DL = `${process.env.PI_INSTALLER_DL_BASE ?? "https://dl.earendil.com"}/pi-roam/stable/manifest.json`;

/** As `Versions` tells it. */
const Told = obj({
	checkedAt: EpochMs,
	failed: str(),
	roam: union([RoamNews, nul()]),
	ultimate: union([UltimateNews, nul()]),
	update: union([Update, nul()]),
});

const Known = barPlugin.document("versions", {
	version: 1,
	schema: Told,
	initial: () => ({ checkedAt: NO_TIME, failed: "", roam: null, ultimate: null, update: null }),
	persist: true,
	checkpointWhen: () => true,
});

/** Server code only: it asks nobody who they are. */
const Checking = barPlugin.local("checking", {
	version: 1,
	params: {},
	members: {
		known: Told,
		/** Reads the update's journal; checks if the last check is `EVERY` ago or an update ended since. */
		due: method(obj({}), obj({})),
		/** Checks now. */
		check: method(obj({}), obj({})),
	},
});

/** Git in the cache. No object it lacks is fetched by itself: but where `lazy` names one. */
const inCache = async (cache: string, args: readonly string[], signal?: AbortSignal, lazy = false) => {
	const { code, out, err } = await run(cache, args, signal, lazy ? {} : { GIT_NO_LAZY_FETCH: "1" });
	if (code !== 0) throw new Error(`git ${args[0]} in the cache: ${err || out}`);
	return out;
};
/** Git's word for a file the commit doesn't hold. */
const isNoFile = (error: unknown) =>
	error instanceof Error && /does not exist in|not a valid object name/i.test(error.message);
const has = async (cache: string, id: string) =>
	id !== "" &&
	(await run(cache, ["cat-file", "-e", `${id}^{commit}`], undefined, { GIT_NO_LAZY_FETCH: "1" })).code === 0;

export function serveVersions(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Checking, (_params, self) => {
		const known = self.document(Known);
		const runtime = self.registry(ServerRuntime);
		let checking: Promise<void> | undefined;

		const journal = async () => {
			const update = readJournal(join(runtime.value.stateDir, "ultimate-update", "journal.json"));
			if (JSON.stringify(update) === JSON.stringify(known.value.update)) return;
			await self.tx(async (tx) => {
				(await tx.draft(known)).update = update;
			}, BACKGROUND_CONTEXT);
		};
		const check = () => {
			checking ??= (async () => {
				const signal = AbortSignal.timeout(PATIENCE);
				const { stateDir, plugins } = runtime.value;
				const cache = join(stateDir, "ultimate-bar", "versions.git");
				const failed: string[] = [];
				const tried = async <T>(what: string, ask: () => Promise<T>) => {
					try {
						return await ask();
					} catch (error) {
						// The log has git's words; the page our own, which name no address.
						console.warn(`ultimate.bar: ${what} could not be asked: ${(error as Error).message}`);
						failed.push(what);
						return undefined;
					}
				};
				const ours = plugins.rows().all.find(({ manifest }) => manifest?.name === barPlugin.name)?.dir;
				const roam = await tried("Pi Roam", async () => {
					await cacheIn(cache, signal);
					return roamNews(cache, signal);
				});
				const ultimate = await tried("Ultimate", async () => {
					await cacheIn(cache, signal);
					return ultimateNews(cache, ours, signal);
				});
				await self.tx(async (tx) => {
					const draft = await tx.draft(known);
					draft.checkedAt = epochNow();
					draft.failed = failed.length === 0 ? "" : `${failed.join(" and ")} could not be asked`;
					if (roam !== undefined) draft.roam = roam;
					if (ultimate !== undefined) draft.ultimate = ultimate;
				}, BACKGROUND_CONTEXT);
				await journal();
			})().finally(() => {
				checking = undefined;
			});
			return checking;
		};
		return {
			known: self.derive([known], ([value]) => value),
			due: async () => {
				await journal();
				const { checkedAt, update } = known.value;
				const since = Date.now() - checkedAt;
				// What was newer before an update is of the code that ran then.
				const updated = update !== null && update.outcome !== "" && update.at > checkedAt;
				// A clock that was set back counts as due.
				if (since >= EVERY || since < 0 || updated) await check();
				return {};
			},
			check: async () => {
				await check();
				return {};
			},
		};
	});

	host.serve(
		Versions,
		(_params, _principal, _admitted, self) => {
			const checking = self.get(Checking, {});
			const known = checking.known;
			// While an owner holds it.
			self.onLive(async (ctx) => {
				while (!ctx.abortSignal?.aborted) {
					try {
						await checking.due({}, ctx);
					} catch (error) {
						if (!ctx.abortSignal?.aborted) reportError("bar: asking what is newer", error, ctx);
					}
					const { checkedAt, update } = known.value;
					const running = update !== null && update.outcome === "";
					await sleep(
						running ? UPDATING : Math.max(1_000, Math.min(JOURNAL, checkedAt + EVERY - Date.now())),
						ctx,
					);
				}
			});
			return {
				checkedAt: self.derive([known], ([{ checkedAt }]) => checkedAt),
				failed: self.derive([known], ([{ failed }]) => failed),
				roam: self.derive([known], ([{ roam }]) => roam),
				ultimate: self.derive([known], ([{ ultimate }]) => ultimate),
				update: self.derive([known], ([{ update }]) => update),
				check: async (_args, ctx) => {
					await checking.check({}, ctx);
					return null;
				},
			};
		},
		{ admit: admitOwner },
	);
}

/** The cache: a bare repository that holds commits without their files. */
async function cacheIn(cache: string, signal: AbortSignal): Promise<void> {
	if (existsSync(join(cache, "HEAD"))) return;
	mkdirSync(cache, { recursive: true, mode: 0o700 });
	await inCache(cache, ["init", "--quiet", "--bare"], signal);
}

/** Fetches `ref` of `url` into `into`: of each commit only what `filter` leaves; with `depth` of them. */
async function fetchInto(
	cache: string,
	name: string,
	url: string,
	ref: string,
	into: string,
	filter: string,
	depth: number,
	signal: AbortSignal,
) {
	// A remote of its own, so that git takes what it lacks for one with no files.
	for (const [key, value] of [
		["url", url],
		["promisor", "true"],
		["partialclonefilter", filter],
	])
		await inCache(cache, ["config", `remote.${name}.${key}`, value], signal);
	await inCache(
		cache,
		[
			"fetch",
			"--quiet",
			"--no-tags",
			"--no-write-fetch-head",
			`--filter=${filter}`,
			`--depth=${depth}`,
			name,
			`+${ref}:${into}`,
		],
		signal,
	);
}

const fetchRoam = (cache: string, signal: AbortSignal) =>
	fetchInto(cache, "pi-roam", PI_ROAM, "refs/heads/main", "refs/pi-roam/main", "tree:0", DEPTH, signal);

/** What came since `from` up to `to` in the cache; -1: `from` isn't in it, as it is older than what was fetched. */
async function since(cache: string, from: string, to: string) {
	if (!(await has(cache, from))) return { count: -1, newer: [] as Commit[] };
	const { count, commits } = await between(cache, from, to);
	return { count, newer: commits.slice(0, NAMED) };
}

async function roamNews(cache: string, signal: AbortSignal): Promise<RoamNews> {
	const { root } = PI_ROAM_CODE;
	const at = epochNow();
	const none = { at, build: "", newestBuild: "", running: null, newest: null, count: -1, newer: [] };
	if ((await headOf(root)) !== "") {
		const started = await roamStarted();
		// The commit of `main` it stands on, as the checkout knows it.
		const base = started === "" ? null : (await codeAt(root, started, "")).commit;
		await fetchRoam(cache, signal);
		const newest = await commitOf(cache, "refs/pi-roam/main");
		return {
			...none,
			kind: "checkout",
			running: base,
			newest,
			...(await since(cache, base?.id ?? "", "refs/pi-roam/main")),
		};
	}
	const [, , build] = BUILD.exec(root) ?? [];
	if (build === undefined) return { ...none, kind: "other" };
	const answer = await fetch(DL, { redirect: "error", signal });
	if (!answer.ok) throw new Error(`pi.dev's channel said ${answer.status}`);
	const manifest = (await answer.json()) as { build?: unknown; sha?: unknown };
	const newestBuild = String(manifest.build ?? "");
	const sha = String(manifest.sha ?? "");
	if (!/^\d{12}$/.test(newestBuild) || !/^[0-9a-f]{40}$/.test(sha)) throw new Error("pi.dev's channel names no build");
	const told = { ...none, kind: "build" as const, build, newestBuild };
	if (newestBuild <= build) return { ...told, count: 0 };
	await fetchRoam(cache, signal);
	const running = await builtFrom(cache, build);
	return { ...told, running, newest: await commitOf(cache, sha), ...(await since(cache, running?.id ?? "", sha)) };
}

/**
 * The commit a build of pi.dev's was made of: its number is the commit's minute in UTC. Of two in one minute the older,
 * as a release's own commit and the one that opens the next cycle share theirs (1.12.0: 145f6b3, then f4d5465).
 */
async function builtFrom(cache: string, build: string): Promise<Commit | null> {
	const { code, out } = await run(
		cache,
		["log", "--format=%H %cd", "--date=format-local:%Y%m%d%H%M", "refs/pi-roam/main"],
		undefined,
		{ GIT_NO_LAZY_FETCH: "1", TZ: "UTC" },
	);
	const id =
		code === 0
			? out
					.split("\n")
					.findLast((line) => line.endsWith(` ${build}`))
					?.split(" ")[0]
			: undefined;
	return id === undefined ? null : commitOf(cache, id);
}

/** The release that runs and what its branch has now. `ours`: this plugin's folder. */
async function ultimateNews(cache: string, ours: string | undefined, signal: AbortSignal): Promise<UltimateNews> {
	const at = epochNow();
	const none = { at, version: "", newest: "", behind: false, releases: [], builds: [] };
	const top = ours === undefined ? "" : await asked(ours, ["rev-parse", "--show-toplevel"]);
	const head = top === "" ? "" : await headOf(top);
	if (head === "") return { ...none, kind: "other" };
	const mine = await commitOf(top, head);
	const installed = readRelease(textOf(join(top, "release.json")));
	const { number, madeOf } = releaseOf(mine);
	if (installed === undefined && madeOf === "") return { ...none, kind: "checkout" };
	// Where `ultimate` fetched it from (`scripts/install/ultimate`).
	const branch = (await asked(top, ["symbolic-ref", "--quiet", "--short", "HEAD"])) || "roam-release";
	const remote = (await asked(top, ["config", "--get", `branch.${branch}.remote`])) || "origin";
	const ref = (await asked(top, ["config", "--get", `branch.${branch}.merge`])) || `refs/heads/${branch}`;
	const url = await asked(top, ["config", "--get", `remote.${remote}.url`]);
	if (url === "") throw new Error("the release's folder names no address");
	await fetchInto(cache, "ultimate", url, ref, "refs/ultimate/release", "blob:none", 1, signal);
	const tip = await commitOf(cache, "refs/ultimate/release");
	if (tip === null) throw new Error("the release's branch has no commit");
	// One file, fetched alone.
	const newest = readRelease(
		await inCache(cache, ["cat-file", "blob", "refs/ultimate/release:release.json"], signal, true).catch(
			ignoring(isNoFile),
		),
	);
	const builds = (await inCache(cache, ["ls-tree", "--name-only", "refs/ultimate/release", "patches/"], signal))
		.split("\n")
		.flatMap((path) => /^patches\/(\d{12})$/.exec(path)?.[1] ?? []);
	const version = installed?.version ?? (number || madeOf);
	const behind = tip.id !== head;
	const asOf = installed?.asOf ?? madeOf;
	const listed = newest?.releases ?? [];
	const mineAt = listed.findIndex((each) => asOf !== "" && each.asOf.startsWith(asOf));
	const releases = !behind
		? []
		: mineAt >= 0
			? listed.slice(0, mineAt)
			: listed.filter((each) => each.at > (mine?.at ?? 0));
	const tipRelease = releaseOf(tip);
	return {
		...none,
		kind: "release",
		version,
		newest: newest?.version ?? (tipRelease.number || tipRelease.madeOf),
		behind,
		releases,
		builds,
	};
}

/** A file's text; empty: there is none. */
function textOf(file: string): string {
	try {
		return readFileSync(file, "utf8");
	} catch (error) {
		if (isMissing(error)) return "";
		throw error;
	}
}

/** A `release.json`'s text; `undefined`: there is none. One that isn't JSON throws. */
function readRelease(text: string | undefined): { version: string; asOf: string; releases: Release[] } | undefined {
	if (!text) return undefined;
	const told = JSON.parse(text) as Record<string, unknown>;
	const releases = Array.isArray(told.releases) ? told.releases : [];
	return {
		version: String(told.version ?? ""),
		asOf: String(told.asOf ?? ""),
		releases: releases.map((each: Record<string, unknown>) => ({
			version: String(each.version ?? ""),
			asOf: String(each.asOf ?? ""),
			at: (Date.parse(String(each.date)) || NO_TIME) as EpochMs,
			landings: Number(each.landings) || 0,
			titles: Array.isArray(each.titles) ? each.titles.map(String) : [],
		})),
	};
}

/** Whether the process that wrote the journal still runs: it is of this machine, as the Pi it changes. */
function isAlive(pid: unknown): boolean {
	if (typeof pid !== "number") return true;
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		// Of another user, but there.
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
}

/**
 * What `ultimate update` wrote last; `null`: nothing. `outcome` "cut": it ended without saying how. One that can't be
 * read throws: it is written whole or not at all.
 */
function readJournal(file: string): Update | null {
	const text = textOf(file);
	if (text === "") return null;
	const told = JSON.parse(text) as Record<string, unknown>;
	const pair = (value: unknown) => {
		// `null`: Pi Roam not of pi.dev's, or a change that leaves Ultimate as it is.
		const { build, commit } = (value ?? {}) as Record<string, unknown>;
		return { build: String(build ?? ""), commit: String(commit ?? "") };
	};
	return {
		step: String(told.step ?? ""),
		from: pair(told.from),
		to: pair(told.to),
		outcome: told.outcome == null ? (isAlive(told.pid) ? "" : "cut") : String(told.outcome),
		summary: String(told.summary ?? ""),
		at: Math.floor(statSync(file).mtimeMs) as EpochMs,
	};
}
