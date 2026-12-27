// Objects of a plugin that loaded and then failed to start: a store whose stored tables refuse its code, a worker whose
// start throws. Pi Roam lists only plugins that fail to load; such an object's failure is only a line in the server's log
// (Chord's `activation_failed` or `object_failed`), from the server and from each session's process. So the loader reads
// that log. Kept on `globalThis`: a load that replaces this plugin's code in the same process goes on with what was read.
import { existsSync } from "node:fs";
import { open, readFile, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { ignoring, isMissing } from "../shared/errors.ts";
import { answer, run } from "../shared/git.ts";

/** An object that failed to start, by its type: the newest failure of all objects of that type. */
export type ObjectFailure = {
	/** Its type, without params: `ultimate.ask.todo-store`. */
	readonly object: string;
	/** Its plugin's name; empty until it is asked for. */
	readonly plugin: string;
	/** `server`, or a session's process. */
	readonly where: "server" | "session";
	readonly error: string;
	readonly at: number;
};

/** The most bytes read back from the log at the first look after a start, and at each look. */
const BACK = 4 * 1024 * 1024;

type Kept = {
	/** How far the log was read, in bytes; `-1`: not yet. */
	offset: number;
	/** What failed, by its type. */
	failed: Map<string, ObjectFailure>;
	/** When each plugin was loaded anew last: what failed before is gone, or says so again. */
	loaded: Map<string, number>;
	/** By a plugin's folder and the commit loaded: when the newest change to its objects came, as `changedAt` found. */
	changed: Map<string, number>;
};
// 2: with `changed`, which the first one lacks.
const KEPT = Symbol.for("ultimate.loader.objects.2");
const kept = globalThis as { [KEPT]?: Kept };
kept[KEPT] ??= { offset: -1, failed: new Map(), loaded: new Map(), changed: new Map() };
const state = kept[KEPT];

/** When this server started: everything started anew then. */
const started = Date.now() - process.uptime() * 1_000;

/** A line of a host's error: its time, a session's process or the server's, and the error as JSON. */
const LINE = /^(\d{4}-\d\d-\d\dT[\d:.]+Z) pi-roam(?:: host| worker \S+?)?: (\{.*\})$/;
const KINDS = new Set(["activation_failed", "object_failed"]);

/**
 * Reads what `log` has got since the last look, and answers what of plugins `ours` fails now. `ours` says by each one's
 * name since when it runs its objects' code (`changedAt`): what failed before was older code, which a load replaced.
 */
export async function failedObjects(
	log: string,
	ours: ReadonlyMap<string, () => Promise<number>>,
): Promise<readonly ObjectFailure[]> {
	const size = await stat(log).then(
		({ size }) => size,
		() => 0,
	);
	// Begun anew, or the first look of this process.
	if (state.offset < 0 || size < state.offset) state.offset = Math.max(0, size - BACK);
	if (size > state.offset) {
		const from = Math.max(state.offset, size - BACK);
		const file = await open(log, "r");
		try {
			const buffer = Buffer.alloc(size - from);
			await file.read(buffer, 0, buffer.length, from);
			const text = buffer.toString("utf8");
			// A line still being written is read at the next look.
			const end = text.lastIndexOf("\n") + 1;
			state.offset = from + Buffer.byteLength(text.slice(0, end));
			for (const line of text.slice(0, end).split("\n")) take(line);
		} finally {
			await file.close();
		}
	}
	const found: ObjectFailure[] = [];
	for (const failure of state.failed.values()) {
		const plugin = ownerOf(failure.object, ours.keys());
		if (plugin === undefined || failure.at <= (state.loaded.get(plugin) ?? 0)) continue;
		if (failure.at > (await ours.get(plugin)!())) found.push({ ...failure, plugin });
	}
	return found;
}

function take(line: string) {
	const found = LINE.exec(line);
	if (found === null) return;
	const at = Date.parse(found[1]!);
	if (!(at >= started)) return;
	let error: { kind?: unknown; object?: unknown; failure?: { kind?: unknown; error?: unknown } };
	try {
		error = JSON.parse(found[2]!);
	} catch {
		return;
	}
	// Broken: it stays failed until something holds it anew. Transient ones are tried again by themselves, waiting ones
	// wait for another that is reported itself.
	if (!KINDS.has(String(error.kind)) || error.failure?.kind !== "broken" || typeof error.object !== "string") return;
	const object = error.object.replace(/\(.*$/, "");
	const where = line.includes(" pi-roam worker ") ? "session" : "server";
	state.failed.set(object, { object, plugin: "", where, error: reasonOf(String(error.failure.error), object), at });
}

/** Chord's words without what they repeat: `unavailable: <object>: <object>: <reason> (cause: <object>: <reason>)`. */
function reasonOf(error: string, object: string): string {
	const whole = error.replace(/ \(cause: [\s\S]*\)$/, "");
	const at = whole.lastIndexOf(`${object}: `);
	return at < 0 ? whole : whole.slice(at + object.length + 2);
}

/** The plugin of `plugins` an object's type is of: the longest name it begins with. */
function ownerOf(object: string, plugins: Iterable<string>): string | undefined {
	let owner: string | undefined;
	for (const plugin of plugins)
		if (object.startsWith(`${plugin}.`) && plugin.length > (owner?.length ?? 0)) owner = plugin;
	return owner;
}

/**
 * Whether a change of `files` (whole paths) reaches the objects of the plugin in `dir`: its `server.ts` or `worker.ts`, or
 * what they import. Only then does a load start them again; one that changes its page alone leaves a failed one failed.
 */
export async function reachesObjects(dir: string, files: ReadonlySet<string>): Promise<boolean> {
	return [...(await objectFiles(dir))].some((file) => files.has(file));
}

/** The files of the plugin in `dir` its objects run: its `server.ts` and `worker.ts`, and what they import. */
async function objectFiles(dir: string): Promise<ReadonlySet<string>> {
	const seen = new Set<string>();
	const next = [join(dir, "server.ts"), join(dir, "worker.ts")];
	for (let file = next.pop(); file !== undefined; file = next.pop()) {
		if (seen.has(file)) continue;
		seen.add(file);
		// A plugin may have no `worker.ts`, or no `server.ts`.
		const text = (await readFile(file, "utf8").catch(ignoring(isMissing))) ?? "";
		for (const [, path] of text.matchAll(/(?:from|import)\s*\(?\s*"(\.{1,2}\/[^"]+)"/g))
			next.push(resolve(dirname(file), path!));
	}
	return seen;
}

/**
 * Since when the plugin in `dir`, of the checkout `folder` whose branch `target` was loaded at `commit`, runs its objects'
 * code: when `target` came to the newest commit that changed it, by git's record of the branch. A load follows within
 * seconds. 0: before this server started, or git keeps no record. It holds across a restart of this plugin, which forgets
 * the loads it saw (`loadedAnew`).
 */
export async function changedAt(folder: string, target: string, commit: string, dir: string): Promise<number> {
	const key = `${dir}\0${commit}`;
	const known = state.changed.get(key);
	if (known !== undefined) return known;
	let at = 0;
	const files = [...(await objectFiles(dir))].filter((file) => existsSync(file));
	const args = ["log", "-1", "--first-parent", "--format=%H", commit, "--", ...files];
	const newest = files.length === 0 ? "" : ((await answer(folder, args)) ?? "");
	if (newest !== "") {
		const args = ["log", "--walk-reflogs", "--date=unix", "--format=%H %gd", `refs/heads/${target}`];
		const moves = ((await answer(folder, args)) ?? "").split("\n");
		for (const move of moves) {
			const [, tip, seconds] = /^(\S+) .*\{(\d+)\}$/.exec(move) ?? [];
			if (tip === undefined) break;
			const contains = (await run(folder, ["merge-base", "--is-ancestor", newest, tip])).code === 0;
			if (!contains) break;
			// It came before this server started, which ran it from the start.
			if (Number(seconds) * 1_000 < started) {
				at = 0;
				break;
			}
			at = Number(seconds) * 1_000;
		}
	}
	state.changed.set(key, at);
	return at;
}

/** Plugins `plugins` are loaded anew now: their objects start again, and what fails says so again. */
export function loadedAnew(plugins: readonly string[]) {
	const now = Date.now();
	for (const plugin of plugins) state.loaded.set(plugin, now);
}
