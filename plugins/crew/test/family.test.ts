// The project's agents: @ultimate's session makes them, and who may read what each is told is the server's to say.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	idOf,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type PagePerson, person, within } from "@earendil-works/pi-roam/v1/testing";
import { RepositoryKind } from "../../branches/contract.ts";
import { AgentsKind } from "../agents.ts";
import { AgentsOf } from "../own.ts";
import { ROLES, roleText } from "../roles.ts";
import { World } from "./world.ts";

const w = new World();
before(() => w.open());
after(() => w.close());

const git = (...args: string[]) =>
	execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@localhost", ...args], { cwd: w.folder });

function write(name: string, text: string): void {
	mkdirSync(join(w.folder, ".pi/agents"), { recursive: true });
	writeFileSync(join(w.folder, ".pi/agents", name), text);
}

/** The project's Agents, once @ultimate's session made them. */
async function agents() {
	await w.say(await w.ultimate(), "Hi");
	return w.asServer(async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: w.project, kind: AgentsKind.name, from: "here" });
		const { rows } = await until(things.list, (now) => now.rows.length > 0, within("the agents", ctx));
		return idOf(AgentsKind, rows[0]!)!;
	});
}

const member = (name: string, role: "viewer" | "participant" | "editor", at: WorkspaceId = w.project) =>
	person(w.server, { name, in: [at], role }, context);

it("tells Editors what an agent is told, and refuses everybody below them", async () => {
	git("init", "-q", "-b", "main");
	write("checker.md", "---\ndescription: Checks it.\ntools: read\n---\nLanded words.");
	write("reviewer.md", "Added words.");
	git("add", "-A");
	git("commit", "-q", "-m", "agents");
	await (await w.server.client(w.owner, context)).root(async (ctx) => {
		const make = withTicks(await ctx.get(Workspace, { workspace: w.project }), "make")!;
		await make.makeThing({ kind: RepositoryKind.name, name: "Repository", input: { folder: w.folder } }, ctx);
	}, context);
	const thing = await agents();
	/** Over a link, as a page reads it; `undefined`: the server grants no such call. */
	const read = async (who: PagePerson, name: string) =>
		(await w.server.client(who, context)).root(async (ctx) => {
			const held = await ctx.get(AgentsKind.contract, { workspace: w.project, thing });
			assert.equal(held.family?.value.length, 7);
			const own = held.own!.value;
			assert.deepEqual(
				own.agents.map((agent) => [agent.name, agent.adds, agent.fault]),
				[
					["checker", false, null],
					["reviewer", true, null],
				],
			);
			assert.equal(JSON.stringify(own).includes("words"), false);
			return held.instructions?.({ name }, ctx);
		}, context);
	for (const who of [w.owner, await member("Ed", "editor")]) {
		assert.match((await read(who, "checker"))!, /Landed words\.$/);
		assert.match((await read(who, "reviewer"))!, /Added words\.$/);
		assert.equal(await read(who, "tester"), roleText("tester"));
	}
	for (const who of [await member("Pat", "participant"), await member("Vic", "viewer")])
		assert.equal(await read(who, "checker"), undefined);
});

it("shows a guest of one session nothing of the project's own agents", async () => {
	const thing = await agents();
	const session = await w.session();
	const guest = await member("Gus", "editor", session);
	await (await w.server.client(guest, context)).root(async (ctx) => {
		const held = await ctx.get(AgentsKind.contract, { workspace: session, thing });
		assert.deepEqual(held.own?.value, { state: "elsewhere", agents: [], more: 0 });
		assert.equal(held.instructions, undefined);
	}, context);
});

it("starts helpers from what landed alone, a shipped one with its own text and tools", async () => {
	const session = await w.session();
	const role = (name: string) =>
		w.server.host.root(async (ctx) => (await ctx.get(AgentsOf, { session })).role({ role: name }, ctx), context, {
			principal: { kind: "worker", session },
		});
	write("checker.md", "---\ndescription: Checks it.\ntools: read, bash\n---\nNobody landed this.");
	write("intruder.md", "---\ndescription: Not landed.\ntools: bash\n---\nNobody landed this.");
	const checker = await role("checker");
	assert.match(checker.text, /Landed words\.$/);
	assert.deepEqual(checker.tools, ["read"]);
	await assert.rejects(role("intruder"), /no such role/);
	const reviewer = await role("reviewer");
	assert.ok(reviewer.text.startsWith(roleText("reviewer")) && reviewer.text.endsWith("Added words."));
	assert.deepEqual(reviewer.tools, ROLES.reviewer.tools);
	// A file with a fault breaks no shipped helper.
	write("reviewer.md", "---\ntools: write\n---\nMore tools.");
	git("add", "-A");
	git("commit", "-q", "-m", "a fault");
	assert.equal((await role("reviewer")).text, roleText("reviewer"));
	await assert.rejects(role("ultimate"), /no such role/);
});
