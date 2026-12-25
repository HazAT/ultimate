// What the loader waits for before it loads what landed: a landing under way, and edits that are not committed.
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { until } from "@earendil-works/pi-roam/v1";
import { within } from "@earendil-works/pi-roam/v1/testing";
import { appears, commit, git } from "../../branches/test/world.ts";
import { folder, land, loaded, open, plugins, runtime, settled, w } from "./landed.ts";

beforeEach(open);
afterEach(() => w.close());

it("lets a landing under way end before the lander is reloaded, and never loads what isn't committed", async () => {
	writeFileSync(join(w.base, "hold"), "");
	const { session, worktree } = await w.started();
	commit(worktree, "thanks.txt", "thanks\n");
	await w.submit(session);
	await appears(join(w.base, "checking"));
	const before = (await loaded(() => true)).commit;
	land("branches/server.ts", (text) => `${text}\n// changed\n`);
	// A page's file alone waits for nothing; behind a change that waits it does.
	const landed = land("branches/web.tsx", (text) => `${text}\n// changed\n`);
	// The lander sees that main moved and begins again, on the new main.
	rmSync(join(w.base, "checking"));
	await appears(join(w.base, "checking"));
	await new Promise((next) => setTimeout(next, 5_000));
	assert.equal((await loaded(() => true)).commit, before);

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
