// What an agent is told of branches, all of which its session's readers read too: a private branch without its words, a
// refusal with the check's last lines, and how things stand.
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type SessionId } from "@earendil-works/pi-roam/v1";
import { person } from "@earendil-works/pi-roam/v1/testing";
import { State } from "../../agent/own.ts";
import { Told } from "../own.ts";
import { commit, World } from "./world.ts";

const CHECK =
	'test ! -f CHANGELOG.md || { for i in $(seq 40); do echo "line $i"; done; echo "$PWD: written by the release script"; exit 3; }';

describe("an agent is told", () => {
	let w: World;
	const list = (session: SessionId) =>
		w.as(
			{ kind: "worker", session },
			async (ctx) => (await (await ctx.get(Told, { session })).list({}, ctx)).branches,
		);
	const now = (session: SessionId) =>
		w.as({ kind: "worker", session }, async (ctx) => (await ctx.get(State, { session })).now({}, ctx));
	const setPrivate = (session: SessionId, on: boolean) =>
		w.things((things) => things.setPrivate({ workspace: session, private: on }, context));

	beforeEach(async () => {
		w = new World();
		await w.open([CHECK]);
	});
	afterEach(() => w.close());

	it("why a landing was refused, without folders: its own session and its starter, nobody else's", async () => {
		const { session, worktree } = await w.started("Add a changelog", "a");
		const other = await w.started("Other work", "b");
		commit(worktree, "CHANGELOG.md", "- Greeting\n");
		await w.submit(session);
		await w.branch("the refusal", ({ state }) => state === "failed", "Add a changelog");
		for (const who of [w.starter, session]) {
			const found = (await list(who)).find(({ title }) => title === "Add a changelog")!;
			assert.equal(found.reason, "the check failed");
			assert.match(found.output, /line 40\n<repository>.*: written by the release script$/);
			assert.equal(found.output.includes("line 20"), false);
			assert.equal(found.output.includes(w.base), false);
		}
		const seen = (await list(other.session)).find(({ title }) => title === "Add a changelog");
		assert.equal(seen?.output ?? "", "");
		assert.match(
			await now(w.starter),
			/"Add a changelog" its landing was refused: the check failed; its session works/,
		);
	});

	it("not what a private branch is kept for", async () => {
		const { session, worktree } = await w.started("Salary plan", "a");
		await setPrivate(session, true);
		await person(w.server, { name: "Vic", in: [w.project], role: "viewer" }, context);
		commit(worktree, "salaries.txt", "4711\n");
		const { branch } = await w.branch("it", () => true);
		await w.call(w.starter, (work, ctx) => work.conclude({ branch, note: "No" }, ctx));
		await w.branch("it kept", ({ cleanup }) => cleanup.state === "kept");
		const again = await w.call(w.starter, (work, ctx) => work.conclude({ branch, note: "No" }, ctx));
		assert.equal(JSON.stringify(again.cleanup).includes("salaries"), false);
		const told = (await w.inputs(w.starter, /is finished but kept/)).join();
		assert.equal(told.includes("salaries"), false);
	});

	it("that a private branch stopped, not why", async () => {
		const { session } = await w.started("Salary plan", "a");
		await setPrivate(session, true);
		await person(w.server, { name: "Vic", in: [w.project], role: "viewer" }, context);
		await w.breaks(session);
		await w.branch("its stop", ({ stopped }) => stopped !== null);
		assert.match(await now(w.starter), /private, not to be named here \(branch \S+\): stopped$/m);
	});

	it("which branch one waits for, not the title of a private one", async () => {
		const { session } = await w.started("Salary plan", "a");
		const plain = await w.started("Other work", "b");
		const all = await list(w.starter);
		const idOf = (title: string) => all.find((each) => each.title === title)!.branch;
		const wait = { branch: idOf("Other work"), for: idOf("Salary plan") };
		await w.call(w.starter, (work, ctx) => work.wait(wait, ctx));
		assert.match(await now(w.starter), /"Other work" waits for the branch "Salary plan"/);
		await setPrivate(session, true);
		await person(w.server, { name: "Vic", in: [w.project], role: "viewer" }, context);
		const found = (await list(w.starter)).find((each) => each.session === plain.session);
		assert.equal(found?.reason, "waits for another branch");
		const state = await now(w.starter);
		assert.match(state, /"Other work" waits for another branch/);
		assert.equal(state.includes("Salary"), false);
	});

	it("no word of a private branch while someone who reads along may not open it", async () => {
		const { session, worktree } = await w.started("Salary plan", "a", "HR");
		await setPrivate(session, true);
		// Only the owner is here: nobody is kept out.
		assert.equal((await list(w.starter))[0]!.title, "Salary plan");
		assert.match(await now(w.starter), /"Salary plan" \(HR\)[\s\S]*Your plugins: all on, none fails to load/);

		await person(w.server, { name: "Vic", in: [w.project], role: "viewer" }, context);
		const [found] = await list(w.starter);
		assert.deepEqual([found!.private, found!.state, found!.session], [true, "working", ""]);
		assert.ok(found!.branch !== "");
		const state = await now(w.starter);
		assert.match(state, /private, not to be named here/);
		commit(worktree, "file.txt", "two\n");
		await w.submit(session);
		const [request] = await w.asked(w.owner);
		assert.equal((await list(w.starter))[0]!.reason, "");
		await w.reply(w.owner, request!.request);
		await w.branch("the landing", ({ state }) => state === "landed");
		const told = (await w.inputs(w.starter, /A private branch you started/)).join();
		for (const text of [JSON.stringify(found), state, await now(w.starter), told])
			for (const word of ["Salary", "salary", "HR", session])
				assert.equal(text.includes(word), false, `${word}: ${text}`);
	});
});
