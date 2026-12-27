// What this Pi runs: Pi Roam's own code, read once when this process started, and the plugins of each source, read at each
// load. The folders may be ahead of both, so their commits are noted here, and what they are at now is told apart from it.
// It looks at a start, after a load, when plugins begin or stop to differ from their files, and when an owner asks.
import { readFileSync, readlinkSync } from "node:fs";
import { basename, dirname, join, sep } from "node:path";
import {
	type Ctx,
	contribute,
	type FacetHost,
	type FollowAttach,
	type FollowObserver,
	type PiRoamPrincipal,
	type PluginRow,
	reportError,
	sleep,
} from "@earendil-works/pi-roam/v1";
import { admitOwner, type ListedSource, PI_ROAM_CODE, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { codeOf, isMissing } from "../shared/errors.ts";
import { between, codeAt, commitAt, commitOf, headOf, releaseOf, uncommittedIn, versionAt } from "./commits.ts";
import { type Code, type PluginSource, Runs, type Told } from "./contract.ts";
import { barPlugin } from "./plugin.ts";

/** How long a source has to look loaded, in ms: Pi Roam takes a moment to see that files changed. */
const SETTLED = 1_500;

/** What a source's plugins were loaded from. */
type Note = { readonly commit: string; readonly edited: boolean };
/** Kept as long as the process, whatever code of ours is loaded meanwhile: so long does Pi Roam's code run. */
type Notes = {
	/** Pi Roam's commit at the start; empty: not known. */
	roam?: string;
	/** By folder. */
	readonly sources: Map<string, Note>;
	/** When somebody looked last. */
	lookedAt: number;
};
const NOTES = Symbol.for("ultimate.bar.runs.1");
const kept = globalThis as { [NOTES]?: Notes };
kept[NOTES] ??= { sources: new Map(), lookedAt: 0 };
const notes = kept[NOTES];

/** A source with plugins found, as Pi Roam lists it. */
type Found = {
	readonly name: string;
	readonly folder: string;
	readonly rows: readonly PluginRow[];
	readonly listed: ListedSource | undefined;
};

/** The commit Pi Roam's checkout was at when this process started; empty: not known, or no checkout. */
export async function roamStarted(): Promise<string> {
	notes.roam ??= await commitAt(PI_ROAM_CODE.root, Date.now() - process.uptime() * 1_000);
	return notes.roam;
}

export function serveRuns(host: FacetHost<PiRoamPrincipal>): void {
	let told: Told | null = null;
	const observers = new Set<FollowObserver<unknown>>();
	const attach: FollowAttach<Told | null> = async (observer) => {
		observers.add(observer);
		return { value: told, detach: () => void observers.delete(observer) };
	};
	let look: () => Promise<void> = async () => {};

	contribute(host, barPlugin.id("noting"), (self) => {
		const runtime = self.registry(ServerRuntime);
		self.onLive(async (ctx) => {
			const { plugins } = runtime.value;
			let changed = Promise.withResolvers<void>();
			const due = () => changed.resolve();
			let dirty = "";
			const marks = await latest(
				plugins.marks,
				(now) => {
					// Not at each file somebody saves.
					const next = linksOf(now.dirty).join();
					if (next !== dirty) due();
					dirty = next;
				},
				ctx,
			);
			const applied = await latest(plugins.lastApply, due, ctx);
			const listed = await latest(plugins.sources.listed, due, ctx);
			const failures = await latest(plugins.failures, () => {}, ctx);
			dirty = linksOf(marks.now().dirty).join();
			// It was off during a load: nobody noted what that was of.
			if ((applied.now()?.appliedAt ?? 0) > notes.lookedAt) notes.sources.clear();

			const sources = (): Found[] => {
				const now = listed.now();
				const all = now.kind === "ready" ? now.sources : [];
				const byLink = new Map<string, PluginRow[]>();
				for (const row of plugins.rows().all) {
					if (row.origin === "earendil") continue;
					const link = linkOf(row.plugin);
					byLink.set(link, [...(byLink.get(link) ?? []), row]);
				}
				return [...byLink].map(([link, rows]) => {
					const source = all.find(({ repository }) => repository === link);
					const artifact = source?.running;
					const folder = artifact?.kind === "dir" ? artifact.path : above(rows.map(({ dir }) => dir));
					return { name: source?.label ?? shortened(folder, runtime.value.home), folder, rows, listed: source };
				});
			};
			/** Whether files of `rows` aren't what runs, but for those of plugins that fail: a load was tried of them. */
			const waiting = (rows: readonly PluginRow[], failing: readonly string[]) =>
				rows.some(({ plugin }) => marks.now().dirty.includes(plugin) && !failing.includes(plugin));
			const failingOf = () =>
				failures
					.now()
					.flatMap(({ host, failed }) => (host.kind === "session" ? [] : failed.map((each) => each.plugin)));
			/** Whether the files of `rows` are all loaded; one that was never loaded has nothing older that runs. */
			const isLoaded = ({ folder, rows }: Found) => {
				const failing = failingOf() as readonly string[];
				if (waiting(rows, failing)) return false;
				return !notes.sources.has(folder) || !rows.some(({ plugin }) => failing.includes(plugin));
			};
			const stateOf = async (folder: string): Promise<Note> => ({
				commit: await headOf(folder),
				edited: (await uncommittedIn(folder)) > 0,
			});

			const pass = async () => {
				await roamStarted();
				const news = new Map<string, Note>();
				for (const found of sources()) {
					if (!isLoaded(found)) continue;
					const now = await stateOf(found.folder);
					if (!same(now, notes.sources.get(found.folder))) news.set(found.folder, now);
				}
				if (news.size > 0) {
					await sleep(SETTLED, ctx);
					for (const found of sources()) {
						const now = news.get(found.folder);
						if (now !== undefined && isLoaded(found) && same(now, await stateOf(found.folder)))
							notes.sources.set(found.folder, now);
					}
				}
				notes.lookedAt = Date.now();
				const failing = failingOf();
				told = {
					roam: await roamNow(await roamStarted(), runtime.value),
					sources: await Promise.all(
						sources().map((found) =>
							sourceNow(found, notes.sources.get(found.folder), waiting(found.rows, []), failing),
						),
					),
				};
				const value = told;
				for (const observer of observers)
					observer.advance({ kind: "value", value, ops: [["r", value]], retired: false }, ctx);
			};
			/** The look that began last; whoever asks meanwhile waits for the one after it. */
			let last: Promise<void> = Promise.resolve();
			let next: Promise<void> | undefined;
			look = () => {
				next ??= last.then(() => {
					next = undefined;
					last = pass().catch((error) => {
						if (!ctx.abortSignal?.aborted) reportError("bar: looking at what this Pi runs", error, ctx);
					});
					return last;
				});
				return next;
			};
			const ended = Promise.withResolvers<void>();
			ctx.abortSignal?.addEventListener("abort", () => ended.resolve(), { once: true });
			try {
				while (!ctx.abortSignal?.aborted) {
					changed = Promise.withResolvers();
					await look();
					await Promise.race([changed.promise, ended.promise]);
				}
			} finally {
				for (const each of [marks, applied, listed, failures]) each.stop();
			}
		});
	});

	host.serve(
		Runs,
		(_params, _principal, _admitted, self) => ({
			runs: self.follow<Told | null>(attach),
			look: async () => {
				await look();
				return null;
			},
		}),
		{ admit: admitOwner },
	);
}

/** Pi Roam's code as it runs, `commit` at the start, and what its folder has now. */
async function roamNow(commit: string, { plugins, home }: ServerRuntime): Promise<Told["roam"]> {
	const { root } = PI_ROAM_CODE;
	// A plugin of Pi Roam's own has its version, as this process read it at its start.
	const version = plugins.rows().all.find(({ origin }) => origin === "earendil")?.manifest?.version ?? "";
	const head = await headOf(root);
	/** Of a checkout all of it. */
	const top = head === "" ? root : join(root, "../..");
	const folder = shortened(top, home);
	if (head === "") {
		const now = built(root, version);
		const newer = newerBuild(root);
		return {
			git: false,
			now,
			next: newer === undefined ? null : built(newer, versionIn(newer)),
			uncommitted: 0,
			folder,
		};
	}
	const now = commit === "" ? { ...built(root, version), build: "" } : await codeAt(root, commit, version);
	const next = commit === "" || commit === head ? null : await codeAt(root, head, await versionAt(root, head));
	return { git: true, now, next, uncommitted: await uncommittedIn(top), folder };
}

/** pi.dev's folder of a build, and ours of one with our patches (`scripts/install/patches.mjs`). */
export const BUILD = /^(.*)\/pi-roam\/(\d{12})(-ultimate-[0-9a-f]+)?\/node_modules\/@earendil-works\/pi-roam$/;

/** Pi Roam's code in `root` without git. */
function built(root: string, version: string): Code {
	const [, , build = "", ours] = BUILD.exec(root) ?? [];
	const none = { main: false, commit: null, tag: "", after: 0, patches: [], patchCount: 0 };
	return { ...none, version, build, patched: ours !== undefined };
}

/** The build that a restart starts, where pi.dev's installer or ours put another one in place of that in `root`. */
function newerBuild(root: string): string | undefined {
	const [, install, build, ours = ""] = BUILD.exec(root) ?? [];
	if (install === undefined) return undefined;
	let name: string;
	try {
		name = basename(readlinkSync(join(install, "current")));
	} catch (error) {
		// No link: nothing was put in its place.
		if (isMissing(error) || codeOf(error) === "EINVAL") return undefined;
		throw error;
	}
	return name === build + ours ? undefined : root.replace(`/pi-roam/${build}${ours}/`, `/pi-roam/${name}/`);
}

/** What the build in `root` calls itself; empty: it has no `package.json`. */
function versionIn(root: string): string {
	let text: string;
	try {
		text = readFileSync(join(root, "package.json"), "utf8");
	} catch (error) {
		if (isMissing(error)) return "";
		throw error;
	}
	return String(JSON.parse(text).version);
}

async function sourceNow(
	{ name, folder, rows, listed }: Found,
	note: Note | undefined,
	waits: boolean,
	failing: readonly string[],
): Promise<PluginSource> {
	const versions = [...new Set(rows.flatMap(({ manifest }) => manifest?.version ?? []))];
	const about = {
		name,
		ultimate: rows.some(({ manifest }) => manifest?.name === barPlugin.name),
		failed: rows.filter(({ plugin }) => failing.includes(plugin)).map((row) => row.manifest?.name ?? row.plugin),
		...{ edited: false, uncommitted: 0, waits, next: null, newer: [], newerCount: 0, madeOf: "" },
	};
	const artifact = listed?.running;
	if (artifact?.kind === "npm") return { ...about, version: artifact.version, git: false, commit: null };
	const head = await headOf(folder);
	if (artifact?.kind === "git") {
		// Its copy may have come without git's own folder.
		const known = head === artifact.commit ? await commitOf(folder, head) : null;
		const { number, madeOf } = releaseOf(known);
		const version = artifact.ref.kind === "tag" ? artifact.ref.name : number;
		const commit = known ?? { id: artifact.commit, title: "", at: 0 as never };
		return { ...about, version, git: true, commit, madeOf };
	}
	if (head === "") return { ...about, version: versions.length === 1 ? versions[0]! : "", git: false, commit: null };
	const commit = note === undefined ? null : await commitOf(folder, note.commit);
	const isBehind = waits && note !== undefined && note.commit !== head;
	const newer = isBehind ? await between(folder, note.commit, head) : { count: 0, commits: [] };
	const { number, madeOf } = releaseOf(commit);
	return {
		...about,
		version: number,
		git: true,
		commit,
		madeOf,
		edited: note?.edited ?? false,
		uncommitted: await uncommittedIn(folder),
		next: isBehind ? await commitOf(folder, head) : null,
		newer: newer.commits,
		newerCount: newer.count,
	};
}

const same = (a: Note, b: Note | undefined) => a.commit === b?.commit && a.edited === b.edited;

/** The name of its source's link, which each of a source's plugins is called after. */
const linkOf = (plugin: string) => plugin.split("/")[0] ?? "";
const linksOf = (plugins: readonly string[]) => [...new Set(plugins.map(linkOf))].sort();

/** The folder all of `folders` are in; of a single one that itself. */
function above(folders: readonly string[]): string {
	const [first = "", ...others] = folders;
	let folder = first;
	while (folder !== dirname(folder) && others.some((each) => each !== folder && !each.startsWith(folder + sep)))
		folder = dirname(folder);
	return folder;
}

const shortened = (folder: string, home: string) =>
	folder === home || folder.startsWith(home + sep) ? `~${folder.slice(home.length)}` : folder;

/** The newest value of one of Pi Roam's records; `heard` is told each one after the first. */
async function latest<T>(attach: FollowAttach<T>, heard: (value: T) => void, ctx: Ctx<PiRoamPrincipal>) {
	let value: T | undefined;
	const attached = await attach(
		{
			advance: (call) => {
				if (call.kind !== "value") return;
				value = call.value as T;
				heard(value);
			},
			end: () => {},
		},
		ctx,
	);
	if (attached === undefined) throw new Error("bar: Pi Roam keeps no such record");
	value ??= attached.value;
	return { now: () => value as T, stop: () => attached.detach() };
}
