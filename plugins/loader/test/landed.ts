// The world of the loader's tests. `open` makes it, and each test file closes `w`.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { BACKGROUND_CONTEXT as context, type SessionId, until, withTicks } from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { testServer, thingsStore, within } from "@earendil-works/pi-roam/v1/testing";
import { StandingKind } from "../../agent/contract.ts";
import { commit, git, World } from "../../branches/test/world.ts";

export let w: World;
export let runtime: ServerRuntime;
/** The plugins' folder, and the repository it is in. */
export let plugins: string;
export let folder: string;
export let ultimate: SessionId;

const HOLD = 'touch "$BASE/checking"; while [ -e "$BASE/hold" ]; do sleep 0.05; done';

/** Makes the @ultimate of `w`'s project; its session. */
export async function makeUltimate(w: World): Promise<SessionId> {
	const by = { kind: "person", person: w.owner.person } as const;
	const things = await thingsStore(w.server.host, context);
	const made = { workspace: w.project, kind: StandingKind.name, name: "@ultimate", input: {}, by };
	const thing = (await things.make(made, context)) as never;
	const session = await w.asServer(async (ctx) => {
		const standing = withTicks(await ctx.get(StandingKind.contract, { workspace: w.project, thing }), "read")!;
		return (await until(standing.session, (found) => found !== null, within("@ultimate", ctx)))!;
	});
	await w.use(session, w.model);
	return session;
}

/** Opens the world: the plugins a git repository, a project on it, and its @ultimate at rest. */
export const open = () => openWith(() => []);

/** The same, with the further plugin folders `more` makes in the world's base before the server starts. */
export async function openWith(more: (base: string) => readonly string[]): Promise<void> {
	w = new World();
	const settings = { folder: "" };
	await w.open([`BASE='${w.base}'; ${HOLD}`], settings, (given) => {
		const all = [...given, ...more(w.base)];
		plugins = all[0]!;
		folder = dirname(plugins);
		settings.folder = folder;
		// No packages to install: `packages.test.ts` has those.
		const lock = { name: "plugins", version: "0.1.0", lockfileVersion: 3, packages: {} };
		writeFileSync(join(plugins, "package-lock.json"), JSON.stringify(lock));
		git(folder, "init", "--quiet", "-b", "main");
		git(folder, "config", "user.name", "Test");
		git(folder, "config", "user.email", "test@example.com");
		git(folder, "add", ".");
		git(folder, "commit", "--quiet", "-m", "plugins");
		return testServer({ plugins: all, bases: "installed" }, context);
	});
	runtime = (await w.server.host.registry(ServerRuntime, context)).value;
	ultimate = await makeUltimate(w);
	// It has a store of its own from its first run on.
	await w.say(ultimate, "Hi");
	await w.answered(ultimate);
	await loaded(() => true);
}

type Row = {
	readonly folder: string;
	readonly commit: string;
	readonly seen: string;
	readonly at: number;
	readonly copy: string;
};
/** The loader's rows, one per repository: read from the store's file, as no contract gives them. */
export function rowsIn(w: World): readonly Row[] {
	const store = new DatabaseSync(join(w.server.dataDir, "server/store.sqlite"), { readOnly: true });
	try {
		const named = "select name from sqlite_master where type = 'table' and name like '%ultimate.loader.loaded%'";
		const table = store.prepare(named).get()?.name;
		return table === undefined ? [] : (store.prepare(`select * from "${table}"`).all() as Row[]);
	} finally {
		store.close();
	}
}

/** The loader's row once it passes `done`. */
export async function loaded(done: (row: Row) => boolean): Promise<Row> {
	for (;;) {
		const [row] = rowsIn(w);
		if (row !== undefined && done(row)) return row;
		await new Promise((next) => setTimeout(next, 100));
	}
}

/** Edits plugin file `file` and commits it on `main`, as a landing leaves it; the commit. */
export function land(file: string, edit: (text: string) => string): string {
	const text = readFileSync(join(plugins, file), "utf8");
	assert.notEqual(edit(text), text);
	return commit(plugins, file, edit(text));
}

export const copies = () => {
	const all = join(runtime.stateDir, "ultimate-loader");
	return existsSync(all) ? readdirSync(all) : [];
};
export const settled = () =>
	w.asServer((ctx) => until(w.server.plugins, ({ dirty }) => dirty.length === 0, within("all of it loaded", ctx)));
export const told = async (text: RegExp) =>
	(await w.inputs(ultimate, text)).filter((input) => /What landed as/.test(input));
