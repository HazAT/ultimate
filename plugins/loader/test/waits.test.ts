// What the loader waits for before it loads what landed: edits that are not committed; not a landing under way.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { until } from "@earendil-works/pi-roam/v1";
import { within } from "@earendil-works/pi-roam/v1/testing";
import { appears, commit, git } from "../../branches/test/world.ts";
import { folder, land, loaded, open, plugins, runtime, settled, w } from "./landed.ts";

beforeEach(open);
afterEach(() => w.close());

it("loads what landed while a landing's check runs, which a reload leaves running, and never what isn't committed", async () => {
	writeFileSync(join(w.base, "hold"), "");
	const { session, worktree } = await w.started();
	commit(worktree, "plugins/thanks.txt", "thanks\n");
	await w.submit(session);
	const checking = join(w.base, "checking");
	await appears(checking);
	rmSync(checking);
	// Comments alone change no build: nothing would be reloaded.
	let builds = 0;
	const reloaded = (text: string) => `${text}\nexport const build${++builds} = ${builds};\n`;
	// Loaded at once, though the lander is busy; that begins again on the new main, as main moved.
	const landed = land("branches/server.ts", reloaded);
	await loaded((row) => row.commit === landed);
	await settled();
	await appears(checking);
	rmSync(checking);
	// A reload alone: the check goes on, not again.
	const server = join(plugins, "branches/server.ts");
	const reload = () =>
		w.asServer(async (ctx) => {
			await until(w.server.plugins, ({ dirty }) => dirty.length > 0, within("the edit", ctx));
			await runtime.apply(ctx);
		});
	writeFileSync(server, reloaded(readFileSync(server, "utf8")));
	await reload();
	git(folder, "checkout", "--", "plugins/branches/server.ts");
	await reload();
	await new Promise((next) => setTimeout(next, 3_000));
	assert.equal(existsSync(checking), false);

	writeFileSync(join(plugins, "agent/mine.ts"), "not committed\n");
	rmSync(join(w.base, "hold"));
	const { last } = await w.branch("the landing", ({ state }) => state === "landed");
	git(folder, "merge-base", "--is-ancestor", landed, last!.landed);
	await new Promise((next) => setTimeout(next, 5_000));
	assert.notEqual((await loaded(() => true)).commit, last!.landed);
	rmSync(join(plugins, "agent/mine.ts"));
	await loaded((row) => row.commit === last!.landed);
	await settled();
});

it("loads nothing while another plugin of this Pi was edited", async () => {
	const mine = join(w.server.userRoot, "mine");
	const code = (version: number) =>
		`import { defineFacet } from "@earendil-works/pi-roam/v1";\nexport const version = ${version};\nexport default defineFacet(() => void globalThis.setTimeout(() => version, 0));\n`;
	const manifest = { name: "test.mine", version: "0.1.0", title: "Mine", description: "Mine." };
	mkdirSync(mine, { recursive: true });
	writeFileSync(join(mine, "plugin.json"), JSON.stringify(manifest));
	writeFileSync(join(mine, "server.ts"), code(1));
	await w.asServer((ctx) => runtime.apply(ctx));
	writeFileSync(join(mine, "server.ts"), code(2));
	const edited = (dirty: readonly string[]) => dirty.some((name) => name.endsWith("mine"));
	await w.asServer((ctx) => until(w.server.plugins, ({ dirty }) => edited(dirty), within("the edit", ctx)));
	const before = (await loaded(() => true)).commit;
	const landed = land("agent/plugin.json", (text) => text.replace('"title": "', '"title": "New '));
	await new Promise((next) => setTimeout(next, 6_000));
	assert.equal((await loaded(() => true)).commit, before);
	writeFileSync(join(mine, "server.ts"), code(1));
	await loaded((row) => row.commit === landed);
});
