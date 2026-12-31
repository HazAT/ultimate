// What landed is loaded: a real server whose plugins are a git repository, a project on it, and commits as another
// lander makes them, straight on `main`.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { commit, git } from "../../branches/test/world.ts";
import { copies, folder, land, loaded, open, plugins, runtime, settled, told, ultimate, w } from "./landed.ts";

beforeEach(open);
afterEach(() => w.close());

it("loads a commit that moved main, a copy of the data first, and tells @ultimate of one that fails", async () => {
	const good = land("agent/plugin.json", (text) => text.replace('"title": "', '"title": "New '));
	await loaded((row) => row.commit === good);
	const title = () =>
		runtime.plugins.rows().all.find((row) => row.manifest?.name === "ultimate.agent")?.manifest?.title;
	while (title() !== "New Ultimate core") await new Promise((next) => setTimeout(next, 100));
	// No code that may store data changed.
	assert.deepEqual(copies(), []);
	// Once all of it runs, @ultimate hears of it with its next message: a note that wakes nobody.
	// Inputs are read as JSON.
	const runs = new RegExp(`${good} \\(\\\\"change agent/plugin.json\\\\" ${good.slice(0, 7)}\\) is loaded`);
	assert.match((await told(runs)).find((input) => runs.test(input))!, /all of it runs/);

	const bad = land("agent/server.ts", (text) => `${text}\nconst broken = ;\n`);
	const { copy } = await loaded((row) => row.commit === bad);
	const [problem, ...more] = (await told(new RegExp(bad))).filter((input) => input.includes(bad));
	assert.deepEqual(more, []);
	assert.match(problem!, /ultimate\.agent on the server/);
	assert.match(problem!, /Unexpected/);
	// Its one message names the landing, and no note says it runs.
	assert.match(problem!, /\\"change agent\/server.ts\\"/);
	assert.equal(copies().length, 1);
	const stores = readdirSync(copy, { recursive: true }).filter((file) => String(file).endsWith("store.sqlite"));
	assert.ok(stores.includes("server/store.sqlite") && stores.includes(`workers/${ultimate}/store.sqlite`));

	// A commit that changes no plugin is not blamed for it.
	const other = commit(folder, "notes.md", "notes\n");
	await loaded((row) => row.seen === other);
	const good2 = land("agent/server.ts", (text) => text.replace("\nconst broken = ;\n", ""));
	await loaded((row) => row.commit === good2);
	await settled();
	await told(new RegExp(`${good2} .* is loaded`));
	const all = await told(/something fails/);
	assert.equal(all.filter((input) => /something fails/.test(input)).length, 1);
	assert.ok(!all.some((input) => input.includes(`${bad} (`) && /is loaded/.test(input)));
	assert.deepEqual(w.server.errors, []);
});

it("tells @ultimate that a plugin refuses what its newer version stored", async () => {
	const key = '\tkey: ["standing", "slug"],\n});';
	// With the loader itself: its new code must not take a copy of its own while the old one's load still runs.
	writeFileSync(
		join(plugins, "loader/server.ts"),
		`${readFileSync(join(plugins, "loader/server.ts"), "utf8")}\n// new\n`,
	);
	git(folder, "add", "plugins/loader");
	const moved = land("agent/store.ts", (text) =>
		text
			.replace("const Memories = agentPlugin.table(", "const MemoriesV1 = agentPlugin.table(")
			.replace(
				key,
				`${key}\nconst Memories = evolveTable(MemoriesV1, (t) => t.add("pinned", str({ default: "" })));`,
			)
			.replace("import {\n", "import {\n\tevolveTable,\n")
			.replace("tx.put(memories, {", 'tx.put(memories, { pinned: "",'),
	);
	const first = await loaded((row) => row.commit === moved);
	await settled();
	await new Promise((next) => setTimeout(next, 6_000));
	assert.equal((await loaded(() => true)).copy, first.copy);
	assert.equal(copies().length, 1);
	git(folder, "revert", "--no-edit", "HEAD");
	const back = git(folder, "rev-parse", "HEAD");
	const { copy } = await loaded((row) => row.commit === back);
	// A Pi Roam with the patch object-failures lists the plugin as failing on the server; one without it calls it loaded.
	const [problem] = await told(/does not answer|ultimate\.agent on the server/);
	assert.match(problem!, /ultimate\.agent (is loaded and does not answer|on the server)/);
	assert.match(problem!, /newer than the code's 1/);
	assert.ok(problem!.includes(copy));
});
