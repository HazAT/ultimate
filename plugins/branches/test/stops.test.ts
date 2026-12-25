// A branch whose session stops with nothing landed: who is asked, what is told of a private one, and one from an older version.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type SessionId, until, withTicks } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import { person, TEST_MODEL_PROVIDER, testServer } from "@earendil-works/pi-roam/v1/testing";
import { World } from "./world.ts";

let w: World;
/** The plugin's file the waits stand in, as the server loads it. */
let waits: string;
afterEach(() => w.close());
const pause = (ms: number) => new Promise((next) => setTimeout(next, ms));

/** A world whose waits are short, so that a turn that only ended counts soon. */
async function open(
	script: string[] = ["Seen."],
	{ quiet = 700, patience = 700, talk = 700, look = 100, checks = [] as string[] } = {},
) {
	w = new World();
	await w.open(
		checks,
		{},
		async (plugins) => {
			waits = join(plugins[0]!, "branches/stops.ts");
			const source = readFileSync(waits, "utf8");
			const short = source
				.replace("const QUIET = 60_000;", `const QUIET = ${quiet};`)
				.replace("const PATIENCE = 10 * 60_000;", `const PATIENCE = ${patience};`)
				.replace("const TALK = 10 * 60_000;", `const TALK = ${talk};`)
				.replace("const LOOK = 2_000;", `const LOOK = ${look};`);
			assert.equal(short.includes("60_000"), false);
			writeFileSync(waits, short);
			return testServer({ plugins: [plugins[0]!, TEST_MODEL_PROVIDER] }, context);
		},
		script,
	);
}
const LONG = { quiet: 600_000, patience: 600_000, talk: 600_000 };
const stopped = async () => {
	// A refused branch is one `World.branch` gives up on.
	let row = await w.branch("it", () => true);
	for (const end = Date.now() + 20_000; row.stopped === null && Date.now() < end; await pause(50))
		row = await w.branch("it", () => true);
	assert.notEqual(row.stopped, null);
	return row;
};
const told = async (session: SessionId, text: RegExp) =>
	(await w.inputs(session, text)).filter((input) => text.test(input)).length;

/** All that the starter's main chat holds, as text. */
const transcript = () =>
	w.asServer(async (ctx) => {
		const feed = await ctx.get(AgentConversation, { session: w.starter, conversation: ROOT_MAIN });
		return JSON.stringify(await until(withTicks(feed, "read")!.view, (view) => view !== null, ctx));
	});
const STOPPED = "stopped before a landing";

describe("a branch whose run failed", () => {
	it("asks the owners alone, each once, and the first answer counts", async () => {
		await open(["Seen."], LONG);
		const olga = await person(w.server, { name: "Olga" }, context);
		await w.things((things) => things.setOwner({ person: olga.person, owner: true }, context));
		const admin = await person(w.server, { name: "Ada", in: [w.project], role: "admin" }, context);
		const { session } = await w.started("Fix it");
		await w.breaks(session);
		const [mine] = await w.asked(w.owner);
		const [hers] = await w.asked(olga);
		assert.deepEqual(await w.inbox(admin), []);
		await assert.rejects(w.reply(admin, mine!.request));
		await w.reply(olga, hers!.request, "");
		await w.asked(w.owner, 0);
	});
});

it("a branch that had stopped before version 0.5.0 says so in the sidebar, and nobody is told or asked", async () => {
	// No look before the row is as 0.4.0 left it.
	await open(["Seen."], { ...LONG, look: 600_000 });
	const { session } = await w.started("Fix it");
	await w.breaks(session);
	// As Pi Roam's list of sessions shows it, which comes a moment after the failure: one that fails during the update is news.
	const listed = () =>
		w.asServer(async (ctx) => (await (await ctx.get(Things, {})).factsOf({ rows: [session] }, ctx))[0]?.attention);
	while ((await listed()) !== "failed") await pause(20);
	const store = new DatabaseSync(join(w.server.dataDir, "server", "store.sqlite"));
	const [table] = store
		.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE '%branches%branches'")
		.all();
	assert.equal(store.prepare(`UPDATE "${table!.name}" SET "stop" = NULL`).run().changes, 1);
	store.close();
	writeFileSync(waits, readFileSync(waits, "utf8").replace("const LOOK = 600000;", "const LOOK = 100;"));
	w.server = await w.server.restart(context);
	assert.equal((await stopped()).stopped!.kind, "failed");
	await pause(2_000);
	assert.deepEqual(await w.inbox(w.owner), []);
	assert.equal((await transcript()).includes("stopped before a landing"), false);
	// What happens to it from now on is news.
	await w.say(session, "Once more?");
	await w.asked(w.owner);
	assert.equal(await told(w.starter, /stopped before a landing/), 1);
});

describe("a branch whose last answer was to a person", () => {
	it("private, with somebody reading along who may not open it: only that a private one stopped", async () => {
		await open(["Seen."], { quiet: 300, talk: 1_500 });
		const { session } = await w.started("Salary plan", "start-1", "HR");
		await w.things((things) => things.setPrivate({ workspace: session, private: true }, context));
		await person(w.server, { name: "Vic", in: [w.project], role: "viewer" }, context);
		const { branch } = await w.branch("it", () => true);
		await w.say(session, "What does Bob earn?");
		const said = (await w.inputs(w.starter, /A private branch you started/)).filter((text) => text.includes(STOPPED));
		assert.equal(said.length, 1);
		assert.match(
			said[0]!,
			new RegExp(`A private branch you started \\(${branch}\\) stopped before a landing\\. Not everyone`),
		);
		const all = await transcript();
		for (const word of ["Salary", "HR", "Bob", session, "ended its turn", "last answer"])
			assert.equal(all.includes(word), false, word);
	});
});
