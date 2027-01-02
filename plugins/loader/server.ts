// The server side: a loop that sees when the checkout this Pi's plugins run from moved, and loads it with Pi Roam's own
// apply. It asks git, not the lander: a person or another program may move the branch too, and a broken `ultimate.branches`
// must not keep its own repair out.
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { basename, dirname, join, sep } from "node:path";
import {
	arr,
	type ColumnsOf,
	type Ctx,
	constant,
	contribute,
	defineFacet,
	EpochMs,
	epochNow,
	type FacetHost,
	type FollowAttach,
	json,
	type PiRoamPrincipal,
	type PluginMarks,
	query,
	type RowOf,
	reportError,
	type SessionId,
	sleep,
	str,
	Workspace,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { ShellVariableFollowers } from "@earendil-works/pi-roam/v1/server/shell-env";
import { NowParts } from "../agent/contract.now.ts";
import { mainOf } from "../shared/agents.ts";
import { isClosed } from "../shared/closed.ts";
import { deliver, type Report } from "../shared/deliver.ts";
import { unlessEnded } from "../shared/errors.ts";
import { git, tipOf } from "../shared/git.ts";
import { changedIn, hasCommit, lacking, landedIn, locksOf, movedAt, parentOf, uncommitted } from "./checkout.ts";
import { Builder } from "./contract.server.ts";
import { type CutSession, type LoadProblem, LoadProblemEntry } from "./contract.ts";
import { copyStores, dropOldCopies } from "./copies.ts";
import { Notes } from "./notes.ts";
import { changedAt, failedObjects, loadedAnew, type ObjectFailure, reachesObjects } from "./objects.ts";
import { installPackages, ownNpm, topsOf } from "./packages.ts";
import { type Source, sourcesOf } from "./places.ts";
import { loaderPlugin } from "./plugin.ts";
import {
	CUT_LINES,
	failingOf,
	linesOf,
	messageId,
	ownApply,
	type Problem,
	problemsOf,
	problemText,
	type Seen,
	wordsOf,
} from "./problems.ts";
import * as reload from "./reload.ts";
import { namesOf, WAITS, waitingLines } from "./waiting.ts";

/** How often it looks, in ms. */
const EVERY = 2_000;
/** How often it looks for new repositories, in ms. */
const SOURCES = 10_000;
/** How long the checkout may have changes nobody committed before somebody is told, in ms: git may be at work there. */
const DIRTY = 60_000;
/** How long what is committed and not running has to stay so before it counts as left out, in ms: a load may be under way. */
const LEFT = 3 * 60_000;
/** How long until a copy that failed is tried again, in ms. */
const AGAIN = 60_000;
/** How long a message that nothing brings up again may hold up a load, in ms: one that replaces this plugin ends it. */
const TOLD = 20_000;
/** Longer than a login shell that hangs takes to be given up, in ms; nothing tells of it while `pi.shell-env` is off. */
const SHELL = 30_000;
/** Ultimate's core plugin: where it runs from stands for all of Ultimate. */
const CORE = "ultimate.agent";

/** Whether the plugin in `dir` is in repository `folder`: below it, or at its top. */
const holds = (folder: string, dir: string) => dir === folder || dir.startsWith(folder + sep);
/** The project whose repository holds `CORE` here, as the last look for repositories found it. */
let builder: WorkspaceId | null = null;
export const Loaded = loaderPlugin.table("loaded", {
	version: 1,
	columns: {
		/** The repository's folder. */
		folder: str(),
		project: WorkspaceId,
		target: str(),
		/** The commit looked at last, whether or not it changed a plugin. */
		seen: str(),
		/** The commit loaded last, written down before it is: the one a failure is about. */
		commit: str(),
		at: EpochMs,
		/** The copy of the stored data from before it. */
		copy: str(),
		/** The session of the project's @ultimate then: who is told while `ultimate.agent` can't say. */
		ultimate: str<SessionId | "">(),
		/** The problems of `commit` that were told (`Problem.key`). */
		told: json(arr(str()), { version: 1 }),
	},
	key: ["folder"],
});
type LoadedRow = RowOf<ColumnsOf<typeof Loaded>>;

/** The last commit all of which ran: what landed after it may not, in a plugin that isn't loaded. */
export const Ran = loaderPlugin.table("ran", {
	version: 1,
	columns: { folder: str(), commit: str() },
	key: ["folder"],
});

export default defineFacet((host: FacetHost<PiRoamPrincipal>) => {
	reload.serveReloads(host);
	host.serve(Builder, () => ({ read: async () => builder }));
	contribute(host, loaderPlugin.id("loop"), (self) => {
		const runtime = self.registry(ServerRuntime);
		const loaded = self.table(Loaded);
		const ran = self.table(Ran);
		const copies = () => join(runtime.value.stateDir, "ultimate-loader");

		/**
		 * The messages on their way or there: one to a session whose process doesn't start arrives once it does. A load goes
		 * on without waiting for its message, which reports its own failure.
		 */
		const sent = new Set<string>();
		/** The landings the load of `commit` in `row` brought, by title, if this is the first word of it: one for each load. */
		const firstWord = ({ folder, target }: LoadedRow, commit: string) => {
			const load = reload.landingsOf(folder, commit);
			if (load === undefined || !reload.firstWord(folder, commit)) return undefined;
			return namesOf(load.commits, target, load.count - load.commits.length);
		};
		const tell = (row: LoadedRow, problem: LoadProblem, keys: readonly string[], ctx: Ctx<PiRoamPrincipal>) => {
			const id = messageId(problem.kind, problem.commit, keys);
			const { ultimate: session, folder } = row;
			if (session === "" || sent.has(id)) return Promise.resolve();
			sent.add(id);
			const landed = problem.kind === "failed" ? firstWord(row, problem.commit) : undefined;
			const about = landed === undefined ? problem : { ...problem, landed };
			const send = async (root: Ctx<PiRoamPrincipal>) => {
				const entry = { kind: LoadProblemEntry.kind, data: about };
				const text = problemText(about, row.copy, session);
				// Nothing to repair: news for its next run, which wakes nobody (a coordinator that doesn't go on is told of by
				// `branches`, @ultimate of a landing by the landed message before).
				const once = about.cut?.alone || about.kind === "loaded" ? leaveNote : undefined;
				await deliver({ session, id, text, entry }, { plugin: loaderPlugin.name, name: "Loader" }, root, once);
				await self.tx(async (tx) => {
					const now = await tx.get(loaded, { folder });
					if (about.kind === "failed" && now?.commit === about.commit)
						tx.update(loaded, { folder }, { told: [...new Set([...now.told, ...keys])] });
				}, root);
			};
			return runtime.value.host.root(send, ctx).catch((error) => {
				sent.delete(id);
				if (!ctx.abortSignal?.aborted) reportError("loader: telling @ultimate", error, ctx);
			});
		};
		/** `sessions` as everybody who reads session `reader`, @ultimate of `project`, may know them. */
		const named = (
			sessions: readonly string[],
			reader: SessionId | "",
			project: WorkspaceId,
			ctx: Ctx<PiRoamPrincipal>,
		) =>
			runtime.value.host.root(
				(root) =>
					Promise.all(
						sessions.map(async (each): Promise<CutSession> => {
							const session = each as SessionId;
							const known =
								session === reader ||
								(reader !== "" && !(await isClosed({ session, project: reader }, runtime.value.host, root)));
							if (!known) return { session: "", title: "" };
							const { name: title, parent } = (await root.get(Workspace, { workspace: session })).info.value;
							// Every project's @ultimate has the same title.
							if (parent === null || parent === project) return { session, title };
							return {
								session,
								title,
								project: (await root.get(Workspace, { workspace: parent })).info.value.name,
							};
						}),
					),
				ctx,
			);
		/** By folder: the commit loaded last, and which of its problems are on their way to @ultimate. */
		const onWay = new Map<string, { readonly commit: string; readonly keys: Set<string> }>();
		/** Tells what of `problems`, those of the commit in `row`, wasn't told and isn't on its way. */
		const tellNews = async (row: LoadedRow, problems: readonly Problem[], ctx: Ctx<PiRoamPrincipal>) => {
			const { folder, commit, told, ultimate, project } = row;
			const last = onWay.get(folder);
			const way = last?.commit === commit ? last.keys : new Set<string>();
			onWay.set(folder, { commit, keys: way });
			const news = problems.filter(({ key }) => !told.includes(key) && !way.has(key));
			if (news.length === 0) return;
			const keys = news.map(({ key }) => key);
			const lost = news.flatMap(({ cut }) => cut ?? []);
			const failed = news.filter(({ cut }) => cut === undefined);
			const alone = failed.length === 0;
			const cut = { sessions: await named(lost, ultimate, project, ctx), alone };
			for (const key of keys) way.add(key);
			const lines = alone ? CUT_LINES : linesOf(failed);
			void tell(row, { kind: "failed", commit, lines, ...(lost.length > 0 && { cut }) }, keys, ctx);
		};

		/** This Pi's plugins in folder `folder`, by Pi Roam's name of them, and the folders they are in. */
		const pluginsIn = (folder: string) => {
			const rows = runtime.value.plugins
				.rows()
				.all.filter((row) => row.origin !== "earendil" && holds(folder, row.dir));
			return {
				dirs: new Map<string, string>(rows.map(({ plugin, dir }) => [plugin, dir])),
				names: new Map<string, string>(rows.map((row) => [row.plugin, row.manifest?.name ?? row.plugin])),
				// A plugin at the top of its repository has it for its root: the folder above is none of the repository's.
				roots: [...new Set(rows.map(({ dir }) => (dir === folder ? folder : dirname(dir))))],
				tops: topsOf(
					folder,
					rows.map(({ dir }) => dir),
				),
			};
		};

		let since = 0;
		/** When the last two looks for repositories that came to an end began, the older one first. */
		let ended: readonly [number, number] = [0, 0];
		/** `undefined`: not looked yet. */
		let known: readonly Source[] | undefined;
		let silent: ReadonlyMap<string, string> = new Map();
		/** Objects of our plugins that loaded and failed to start, as the server's log said at the last look. */
		let objects: readonly ObjectFailure[] = [];
		let quiet: ReadonlySet<string> = new Set();
		/** The repositories with plugins of this Pi. */
		const sources = async (ctx: Ctx<PiRoamPrincipal>): Promise<readonly Source[]> => {
			if (known !== undefined && Date.now() - since < SOURCES) return known;
			since = Date.now();
			const stored = await self.tx(async (tx) => (await tx.page(loaded, query(Loaded), 100)).items, ctx);
			const now = await runtime.value.host.root((root) => sourcesOf(stored, root), ctx);
			// Twice in a row: one being replaced just now doesn't answer either.
			silent = new Map([...now.silent].filter(([name]) => quiet.has(name)));
			quiet = new Set(now.silent.keys());
			known = now.found.filter(({ folder }) => existsSync(folder) && pluginsIn(folder).names.size > 0);
			const core = runtime.value.plugins.rows().all.find((row) => row.manifest?.name === CORE);
			// The innermost, where one repository lies in another.
			const holding = known.filter(({ folder }) => core !== undefined && holds(folder, core.dir));
			builder = holding.sort((a, b) => b.folder.length - a.folder.length)[0]?.project ?? null;
			ended = [ended[1], since];
			return known;
		};

		/** Whether all that `source` has is committed on its target: any apply may load it once its packages are there. */
		const committed = async ({ folder, target }: Source) => {
			const { roots, tops } = pluginsIn(folder);
			if ((await git(folder, ["branch", "--show-current"])) !== target) return false;
			return (await uncommitted(folder, [...roots, ...locksOf(tops)])) === "";
		};
		/**
		 * Plugins elsewhere that Pi Roam's apply would load too: `edited` by somebody, or `landed` in another repository
		 * looked at here, which counts as edited while it lacks packages, unless `installing`: this one's come first. Two
		 * that waited for each other would wait for ever.
		 */
		const elsewhereOf = async (folder: string, { dirty }: PluginMarks, installing = false) => {
			const others = runtime.value.plugins
				.rows()
				.all.filter((row) => dirty.includes(row.plugin) && !holds(folder, row.dir));
			const landed: string[] = [];
			for (const source of known ?? [])
				if (
					others.some(({ dir }) => holds(source.folder, dir)) &&
					(await committed(source)) &&
					(installing || (await lacking(pluginsIn(source.folder).tops)).length === 0)
				)
					landed.push(source.folder);
			const edited = others
				.filter(({ dir }) => !landed.some((other) => holds(other, dir)))
				.map((row) => `${row.manifest?.name ?? row.plugin} (${row.dir})`);
			return { edited, landed };
		};

		/** Since when a folder has something to load. */
		const waits = new Map<string, number>();
		/** Until when a folder isn't tried again. */
		const rests = new Map<string, number>();
		/** The commit of a folder whose packages could not be installed: the next one is tried, or this one by a new start. */
		const refused = new Map<string, string>();
		/** What the load of a folder waits for, of `WAITS`; none: its next look. */
		const why = new Map<string, string>();
		/** The commit a folder was at before the load under way. */
		const loading = new Map<string, string>();
		/** What was loaded although no commit asked for it, once each. */
		const caughtUp = new Set<string>();

		/** Tells of files saved while `row` was loaded: they may run. */
		const tellLate = async (row: LoadedRow, files: readonly string[], ctx: Ctx<PiRoamPrincipal>) => {
			const late = await uncommitted(row.folder, files);
			const lines = `files changed while it was loaded and may run uncommitted:\n${late}`;
			if (late !== "") void tell(row, { kind: "failed", commit: row.commit, lines }, ["late"], ctx);
		};

		/** The login shell's PATH, empty where it can't be read: where npm is then looked for, as a server's own is often short. */
		const firstRead = Promise.withResolvers<string>();
		let loginPath = firstRead.promise;
		const pathIs = (path: string) => {
			firstRead.resolve(path);
			loginPath = Promise.resolve(path);
		};
		if (ownNpm() !== undefined) pathIs("");
		else
			self.contribute(ShellVariableFollowers, [
				{
					follower: loaderPlugin.id("npm"),
					names: constant(["PATH"]),
					changed: async (_name, value) => pathIs(value ?? ""),
					notFollowed: async (names) => {
						if (names.length > 0) pathIs("");
					},
				},
			]);

		/** Installs the packages that `top` lacks for the commit in `row`; answers whether they are there, else tells why not. */
		const install = async (
			row: LoadedRow,
			top: string,
			names: ReadonlyMap<string, string>,
			marks: () => PluginMarks,
			ctx: Ctx<PiRoamPrincipal>,
		): Promise<boolean> => {
			const { folder, commit } = row;
			try {
				const signal = ctx.abortSignal ?? new AbortController().signal;
				const path = (await Promise.race([loginPath, sleep(SHELL, ctx)])) ?? "";
				const replaced = await installPackages({ folder, top, commit, loginPath: path }, signal);
				// An apply builds only plugins with a changed file of their own, and Pi Roam has no way to ask for more.
				const dirty = new Set<string>(marks().dirty);
				const kept = [...names].filter(([plugin]) => !dirty.has(plugin)).map(([, name]) => name);
				if (replaced.length > 0 && kept.length > 0) {
					const lines = `${replaced.join("\n")}\nAn older one stays in those of these plugins that use it, until a file of theirs changes or the Pi restarts:\n${kept.join(", ")}`;
					const told = tell(row, { kind: "restart", commit, lines }, ["restart", top], ctx);
					await Promise.race([told, sleep(TOLD, ctx)]);
				}
				return true;
			} catch (error) {
				ctx.abortSignal?.throwIfAborted();
				refused.set(folder, commit);
				waits.delete(folder);
				const lines = `its npm packages could not be installed in ${top}, where those from before still are. It is tried again with the next commit and at a start of the Pi, where a plugin that needs a missing one fails. Installed by hand, what changed in the plugins is loaded too.\n${wordsOf(error)}`;
				void tell(row, { kind: "waiting", commit, lines }, ["install"], ctx);
				reload.refused(folder, "its npm packages could not be installed");
				return false;
			}
		};

		/** The folders this run of the plugin looked at. */
		const looked = new Set<string>();
		/**
		 * One look at a repository: tells what fails of the last load, and loads what landed since once nothing is in the way. It
		 * returns where there is nothing to do yet; the next look comes soon.
		 */
		const look = async (
			{ folder, project, target, ultimate }: Source,
			seen: Seen,
			/** Each repository's last load as it stood when `seen` was taken: whose the last apply is. */
			loads: readonly LoadedRow[],
			marks: () => PluginMarks,
			ctx: Ctx<PiRoamPrincipal>,
		) => {
			const { dirs, names, roots, tops } = pluginsIn(folder);
			const files = [...roots, ...locksOf(tops)];
			// The plugins run from the files checked out: another branch there is somebody's own trial.
			if ((await git(folder, ["branch", "--show-current"])) !== target) return void why.set(folder, WAITS.branch);
			const commit = await tipOf(folder, target);
			const write = (row: LoadedRow) => self.tx(async (tx) => void tx.put(loaded, row), ctx);
			const row: LoadedRow = {
				...{ folder, project, target, ultimate, commit, seen: commit },
				...{ at: epochNow(), copy: "", told: [] },
			};
			const before = await self.tx((tx) => tx.get(loaded, { folder }), ctx);
			// The first look: what runs was built from these files when the Pi started or they were installed.
			if (before === undefined) return write(row);
			const own = ownApply(seen.lastApply, folder, loads);
			const problems = problemsOf(seen, names, before.at, own).filter(({ cut }) => cut === undefined);
			const failed = [...failingOf(seen, names, before.at)].map((plugin) => names.get(plugin) ?? plugin);
			reload.check(folder, seen.lastApply, { failed, lines: linesOf(problems) });

			let changed: readonly string[] | undefined;
			if (before.seen === commit) {
				// A load that replaced this plugin left that to its new code.
				if (!looked.has(folder) && epochNow() - before.at < LEFT)
					await tellLate({ ...before, ultimate }, files, ctx);
				looked.add(folder);
				await tellNews({ ...before, ultimate }, problemsOf(seen, names, before.at, own), ctx);
				// Checked out late, or an apply that got lost or cut a session off: committed, and still not what runs.
				const failing = failingOf(seen, names, before.at);
				// One that only doesn't answer may do so because its repair never reached it.
				const broken = failingOf({ ...seen, silent: new Map(), objects: [] }, names, before.at);
				const left = marks().dirty.filter((plugin) => names.has(plugin) && !broken.has(plugin));
				if (left.length > 0) why.set(folder, caughtUp.has(commit) ? WAITS.apply : WAITS.rest);
				else why.delete(folder);
				// It takes two looks for repositories to tell a plugin that doesn't answer (`silent`).
				if (left.length === 0 && failing.size === 0 && ended[0] > before.at) {
					await self.tx(async (tx) => {
						if ((await tx.get(ran, { folder }))?.commit !== commit) tx.put(ran, { folder, commit });
					}, ctx);
					// The load this process did, if nothing was told of it yet.
					const landed = firstWord(before, commit);
					if (landed !== undefined)
						void tell({ ...before, ultimate }, { kind: "loaded", commit, lines: "", landed }, ["loaded"], ctx);
				}
				if (left.length === 0 || caughtUp.has(commit)) return void waits.delete(folder);
				// Somebody's own edits: nothing landed that waits for them.
				if ((await uncommitted(folder, files)) !== "" || (await elsewhereOf(folder, marks())).edited.length > 0)
					return;
				// The load that replaced this plugin is still under way, more likely than not.
				const first = waits.get(folder) ?? Date.now();
				waits.set(folder, first);
				if (Date.now() - first < LEFT) return;
				// The same commit again: what was kept and told of it stays.
				Object.assign(row, { copy: before.copy, told: before.told });
			} else {
				const complete = (await lacking(tops)).length === 0;
				if (refused.get(folder) === commit && !complete) return void why.set(folder, WAITS.packages);
				changed = await changedIn(roots, before.seen, commit);
				if (changed !== undefined && changed.length === 0 && complete)
					return write({ ...before, project, target, ultimate, seen: commit });
				// Landed while the Pi was down: it started on these files, and what they store is moved already. Not those
				// that lacked their packages then.
				const failing = marks().dirty.some((plugin) => names.has(plugin));
				if (complete && !failing && (await movedAt(folder, target)) < Date.now() - process.uptime() * 1_000)
					return write(row);
			}

			const from = waits.get(folder) ?? Date.now();
			waits.set(folder, from);
			if (before.seen !== commit)
				await reload.coming(
					folder,
					commit,
					() => broughtBy(folder, before.seen, commit, changed),
					why.get(folder) ?? WAITS.next,
				);
			if (Date.now() < (rests.get(folder) ?? 0)) return;
			/** Whether another repository's landing is loaded with this one: nobody looked at what is in that. */
			let more = false;
			/** Whether something is in the way now; what a person can do about is told after a while. */
			const blocked = async (installing = false): Promise<boolean> => {
				const mine = await uncommitted(folder, files);
				const { edited, landed } = await elsewhereOf(folder, marks(), installing);
				more = landed.length > 0;
				if (mine !== "" || edited.length > 0) {
					why.set(folder, mine === "" ? WAITS.elsewhere : WAITS.uncommitted);
					const [key, head, all] =
						mine === ""
							? [
									"elsewhere",
									"loading it would also load what was edited in these other plugins, failed to build there or lacks its packages (once that is as it should be, Apply on the Plugins page loads all of it)",
									edited,
								]
							: ["uncommitted", "the checkout has changes that aren't committed", mine.split("\n")];
					const lines = `${head}:\n${all.slice(0, 20).join("\n")}`;
					if (Date.now() - from > DIRTY) void tell(row, { kind: "waiting", commit, lines }, [key], ctx);
					return true;
				}
				return (await tipOf(folder, target)) !== commit;
			};
			const without = await lacking(tops);
			if (await blocked(without.length > 0)) return;
			why.set(folder, WAITS.load);
			if (without.length > 0) reload.preparing(folder, "packages");
			for (const top of without) if (!(await install(row, top, names, marks, ctx))) return;
			// Installing took a while.
			if (without.length > 0 && (await blocked())) return;
			// Tables are declared in `.ts` files; a page's part or a text moves no data.
			const stores =
				more || changed === undefined || changed.some((path) => /\.ts$/.test(path) && !/\/test\//.test(path));
			try {
				if (stores && row.copy === "") {
					reload.preparing(folder, "copy", 0);
					row.copy = await copyStores(runtime.value.dataDir, copies(), commit, (done) =>
						reload.preparing(folder, "copy", done),
					);
				}
			} catch (error) {
				ctx.abortSignal?.throwIfAborted();
				rests.set(folder, Date.now() + AGAIN);
				why.set(folder, WAITS.copy);
				const lines = `the stored data could not be copied first: ${wordsOf(error)}`;
				void tell(row, { kind: "waiting", commit, lines }, ["copy"], ctx);
				return;
			}
			// Copying took a moment.
			if (await blocked()) {
				if (row.copy !== "" && row.copy !== before.copy) await rm(row.copy, { recursive: true, force: true });
				return;
			}
			waits.delete(folder);
			reload.loading(folder);
			if (before.seen === commit) caughtUp.add(commit);
			// Installing and copying took a while.
			row.at = epochNow();
			loading.set(folder, before.seen);
			why.set(folder, WAITS.load);
			// First: the load may replace this plugin, and one that fails is not tried again for the same commit.
			await write(row);
			if (row.copy !== before.copy)
				await dropOldCopies(copies()).catch((error) => reportError("loader: dropping old copies", error, ctx));
			looked.add(folder);
			// Their objects start again: what still fails says so again.
			const touched = new Set(roots.flatMap((root) => (changed ?? []).map((path) => join(root, path))));
			const anew: string[] = [];
			for (const plugin of marks().dirty) {
				const dir = dirs.get(plugin);
				if (dir !== undefined && (changed === undefined || (await reachesObjects(dir, touched))))
					anew.push(names.get(plugin)!);
			}
			loadedAnew(anew);
			try {
				await runtime.value.apply(ctx);
			} catch (error) {
				// This plugin was replaced: the load goes on without it.
				ctx.abortSignal?.throwIfAborted();
				const lines = `Pi Roam could not apply it: ${wordsOf(error)}`;
				reload.refused(folder, lines);
				void tell(row, { kind: "failed", commit, lines }, ["apply"], ctx);
			} finally {
				loading.delete(folder);
			}
			await tellLate(row, files, ctx);
		};

		/** What a load from `from` to `to` brings to `folder`: its commits, newest first, and the plugins whose files it changes. */
		const broughtBy = async (folder: string, from: string, to: string, changed: readonly string[] | undefined) => {
			const { dirs, names, roots, tops } = pluginsIn(folder);
			// Since a commit git no longer has, nobody can say what came.
			const commits = (await hasCommit(folder, from))
				? await landedIn(folder, from, to, [...roots, ...locksOf(tops)])
				: [];
			const touched = new Set((changed ?? []).map((path) => path.split("/")[0] ?? ""));
			const plugins = [...dirs]
				.filter(([, dir]) => (dir === folder ? touched.size > 0 : touched.has(basename(dir))))
				.map(([plugin]) => names.get(plugin)!);
			return { commits, plugins: touched.has("shared") ? [...plugins, "shared"] : plugins };
		};

		/** What landed for the project whose @ultimate is `session` and doesn't run yet, in a line. */
		const notLoaded = async (session: SessionId, ctx: Ctx<PiRoamPrincipal>): Promise<string[]> => {
			const stored = await self.tx(async (tx) => (await tx.page(loaded, query(Loaded), 100)).items, ctx);
			const source = (known ?? stored).find(({ ultimate }) => ultimate === session);
			const row = stored.find(({ folder }) => folder === source?.folder);
			if (source === undefined || row === undefined || !existsSync(source.folder)) return [];
			const { folder, target } = source;
			const { names, dirs, roots, tops } = pluginsIn(folder);
			if (names.size === 0) return [];
			const locks = locksOf(tops);
			const marks = await now(runtime.value.plugins.marks, ctx);
			const failures = await now(runtime.value.plugins.failures, ctx);
			const lastApply = await now(runtime.value.plugins.lastApply, ctx);
			const seen = loading.get(folder) ?? row.seen;
			const waiting = await landedIn(folder, seen, await tipOf(folder, target), [...roots, ...locks]);

			const broken = [...failingOf({ failures, lastApply, silent, objects }, names, row.at)];
			const last = await self.tx((tx) => tx.get(ran, { folder }), ctx);
			const from = last?.commit ?? (await parentOf(folder, row.commit));
			/** What was loaded and doesn't run in one of `plugins`. */
			const lostIn = async (plugins: readonly string[]) => {
				const own = plugins.flatMap((plugin) => dirs.get(plugin) ?? []);
				if (own.length === 0) return [];
				const since = (paths: readonly string[]) => landedIn(folder, from, seen, [...paths, ...locks]);
				const found = await since([...own, ...roots.map((root) => join(root, "shared"))]);
				// None in their own folders: what they import from another plugin's changed.
				return found.length > 0 ? found : since(roots);
			};
			const failed = await lostIn(broken);
			// While something waits, its files are there already and mark their plugins.
			const left = waiting.length > 0 ? [] : marks.dirty.filter((plugin) => !broken.includes(plugin));
			const partly = (await lostIn(left)).filter(({ commit }) => !failed.some((other) => other.commit === commit));
			return waitingLines(
				target,
				[...waiting, ...partly],
				why.get(folder) ?? (waiting.length > 0 ? WAITS.next : WAITS.rest),
				failed,
				broken.map((plugin) => names.get(plugin)!),
				objects.filter(({ plugin }) => [...names.values()].includes(plugin)),
			);
		};
		/** The same, of every project, for the Ultimate above them, whose readers are owners. */
		const notLoadedAnywhere = async (ctx: Ctx<PiRoamPrincipal>): Promise<string[]> => {
			const lines: string[] = [];
			for (const { project, ultimate } of known ?? []) {
				const said = ultimate === "" ? [] : await notLoaded(ultimate, ctx);
				if (said.length === 0) continue;
				const { name } = (await ctx.get(Workspace, { workspace: project })).info.value;
				lines.push(...said.map((line) => `In the project ${name}: ${line}`));
			}
			return lines;
		};
		self.contribute(NowParts, { name: loaderPlugin.name, lines: notLoaded, above: notLoadedAnywhere });

		/** Our plugins by name, and since when each runs its objects' code: what failed before is old. */
		const objectsSince = async (all: readonly Source[], ctx: Ctx<PiRoamPrincipal>) => {
			const since = new Map<string, () => Promise<number>>();
			for (const { folder, target } of all) {
				const row = await self.tx((tx) => tx.get(loaded, { folder }), ctx);
				const { dirs, names } = pluginsIn(folder);
				for (const [plugin, dir] of dirs)
					since.set(names.get(plugin)!, async () =>
						row === undefined ? 0 : changedAt(folder, target, row.commit, dir),
					);
			}
			return since;
		};

		self.onLive(async (ctx) => {
			reload.telling(ctx);
			const view = runtime.value.plugins;
			const failures = await latest(view.failures, ctx);
			const pageErrors = await latest(view.pageErrors, ctx);
			const lastApply = await latest(view.lastApply, ctx);
			const marks = await latest(view.marks, ctx);
			try {
				while (!ctx.abortSignal?.aborted) {
					try {
						const all = await sources(ctx);
						objects = await failedObjects(runtime.value.log, await objectsSince(all, ctx));
						const seen = {
							silent,
							objects,
							failures: failures.now(),
							pageErrors: pageErrors.now().errors,
							lastApply: lastApply.now(),
						};
						// Taken once: a look that begins a load must not hand the apply before it to nobody.
						const loads = await self.tx(async (tx) => (await tx.page(loaded, query(Loaded), 100)).items, ctx);
						for (const source of all) {
							await look(source, seen, loads, marks.now, ctx);
							const { folder } = source;
							if (waits.has(folder)) reload.waiting(folder, why.get(folder) ?? WAITS.next);
							else if (!loading.has(folder)) reload.calledOff(folder);
						}
					} catch (error) {
						if (ctx.abortSignal?.aborted) return;
						reportError("loader: looking at what landed; tried again", error, ctx);
					}
					await sleep(EVERY, ctx).catch(unlessEnded(ctx));
				}
			} finally {
				for (const each of [failures, pageErrors, lastApply, marks]) each.stop();
			}
		});
	});
});

/** Leaves `report` in its session's main conversation without a run. */
async function leaveNote({ session, id, text, entry }: Report, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	const conversation = await mainOf(session, ctx);
	if (conversation === undefined) throw new Error(`loader: session ${session} has no main conversation`);
	await (await ctx.get(Notes, { session })).leave({ conversation, id, text, data: entry?.data ?? null }, ctx);
}

/** The newest value of one of Pi Roam's records. */
async function latest<T>(attach: FollowAttach<T>, ctx: Ctx<PiRoamPrincipal>) {
	let value: T | undefined;
	const attached = await attach(
		{
			advance: (call) => {
				if (call.kind === "value") value = call.value as T;
			},
			end: () => {},
		},
		ctx,
	);
	if (attached === undefined) throw new Error("loader: Pi Roam keeps no such record");
	value ??= attached.value;
	const stop = attached.detach;
	return { now: () => value as T, stop: () => stop() };
}

/** What one of Pi Roam's records says now. */
async function now<T>(attach: FollowAttach<T>, ctx: Ctx<PiRoamPrincipal>): Promise<T> {
	const record = await latest(attach, ctx);
	record.stop();
	return record.now();
}
