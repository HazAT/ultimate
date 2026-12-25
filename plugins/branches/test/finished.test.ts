// What happens to a finished branch on a real server, with real sessions: cleaned up, kept, discarded or swept later.
import assert from "node:assert/strict";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { BranchesStore } from "../stored.ts";
import { commit, git, World } from "./world.ts";

describe("a finished branch", () => {
	let w: World;
	beforeEach(async () => {
		w = new World();
		await w.open(["true"]);
	});
	afterEach(() => w.close());

	const done = (title?: string) => w.branch("the cleanup", ({ cleanup }) => cleanup.state === "done", title);
	const keptFor = (why: RegExp) =>
		w.branch("the branch kept", ({ cleanup }) => cleanup.state === "kept" && why.test(cleanup.reason));

	it("is cleaned up after its landing, and its session restored says what is gone", async () => {
		const { session, worktree } = await w.started();
		commit(worktree, "file.txt", "two\n");
		await w.submit(session);
		const { state, last } = await done();
		assert.equal(state, "landed");
		assert.equal(last?.landed, git(w.source, "rev-parse", "main"));
		assert.equal(existsSync(worktree), false);
		assert.equal(git(w.source, "branch", "--format=%(refname:short)"), "main");
		assert.equal(await w.archived(session), true);
		await w.archive(session, false);
		await w.say(session, "What did you do?");
		await w.answered(session);
		await assert.rejects(w.submit(session, "submit-2"), /were removed after you finished/);
	});

	it("is kept while its worktree is dirty, until a person discards exactly that", async () => {
		const { session, worktree } = await w.started();
		commit(worktree, "file.txt", "two\n");
		await w.submit(session);
		writeFileSync(join(worktree, "notes.txt"), "mine\n");
		const row = await keptFor(/notes\.txt/);
		assert.equal(await w.archived(session), false);
		assert.equal((await w.inputs(w.starter, /is finished but kept/)).length >= 1, true);
		const discard = (work: string) => w.finish((finish, ctx) => finish.discard({ branch: row.branch, work }, ctx));
		await assert.rejects(discard("0000"), /not the work/);
		await discard(row.cleanup.work);
		await done();
		assert.equal(existsSync(worktree), false);
		assert.equal(await w.archived(session), true);
	});

	it("concluded with unlanded commits is kept, and can still land them", async () => {
		const { session, worktree } = await w.started();
		commit(worktree, "file.txt", "two\n");
		const concluded = await w.call(session, (work, ctx) => work.conclude({ note: "Not needed" }, ctx));
		assert.equal(concluded.state, "closed");
		await keptFor(/aren't on main/);
		await w.inputs(w.starter, /concluded without a landing: Not needed/);
		await w.submit(session);
		assert.equal((await done()).state, "landed");
	});

	it("is concluded by its starter only, or an owner", async () => {
		const { session, worktree } = await w.started();
		const other = await w.started("Another", "start-2");
		const { branch } = await w.branch("it", () => true, "Change it");
		await assert.rejects(
			w.call(other.session, (work, ctx) => work.conclude({ branch, note: "No" }, ctx)),
			/there is no such branch/,
		);
		await w.call(w.starter, (work, ctx) => work.conclude({ branch, note: "No" }, ctx));
		await done("Change it");
		assert.equal(existsSync(worktree), false);
		assert.equal(await w.archived(session), true);
		assert.equal(existsSync(other.worktree), true);
	});

	it("left over is swept at the next start; what holds work stays", async () => {
		const { session, worktree } = await w.started();
		commit(worktree, "file.txt", "two\n");
		await w.submit(session);
		writeFileSync(join(worktree, "notes.txt"), "mine\n");
		await keptFor(/notes\.txt/);
		const other = await w.started("Another", "start-2");
		commit(other.worktree, "other.txt", "other\n");
		await w.call(other.session, (work, ctx) => work.conclude({ note: "No" }, ctx));
		await w.branch("the other kept", ({ cleanup }) => cleanup.state === "kept", "Another");
		await w.server.stop(context);
		rmSync(join(worktree, "notes.txt"));
		// Not the plugin's: nobody's row names it.
		const foreign = join(worktree, "..", "mine");
		git(w.source, "worktree", "add", "--quiet", "-b", "mine", foreign);
		w.server = await w.server.restart(context);
		await done("Change it");
		assert.equal(existsSync(worktree), false);
		assert.equal(existsSync(foreign), true);
		await w.branch("still kept", ({ cleanup }) => cleanup.state === "kept", "Another");
		assert.equal(existsSync(other.worktree), true);
		const told = await w.inputs(w.starter, /Another.* is finished but kept/);
		assert.equal(told.filter((text) => /Another.* is finished but kept/.test(text)).length, 1);
	});

	it("can't be submitted once its repository was removed", async () => {
		const { session, worktree } = await w.started();
		commit(worktree, "file.txt", "two\n");
		const { branch, gitBranch } = await w.branch("it", () => true);
		await w.asServer(async (ctx) => {
			const store = await ctx.get(BranchesStore, {});
			await store.retire({ repository: w.repository }, ctx);
			const args = {
				branch,
				call: "late",
				commit: git(worktree, "rev-parse", "HEAD"),
				target: "main",
				divergence: "",
				conversation: "",
				toolCall: "",
				approval: false,
			};
			await assert.rejects(store.submit(args, ctx), /was removed/);
		});
		assert.notEqual(git(w.source, "rev-parse", "main"), git(w.source, "rev-parse", gitBranch));
		assert.equal(await w.archived(session), false);
	});

	it("of a removed repository is cleaned up too, unless it holds work", async () => {
		const { worktree } = await w.started();
		const other = await w.started("Another", "start-2");
		commit(other.worktree, "other.txt", "other\n");
		await w.removeRepository();
		while (existsSync(worktree) || existsSync(`${worktree}.removed`))
			await new Promise((next) => setTimeout(next, 20));
		assert.equal(existsSync(other.worktree), true);
		assert.match(git(w.source, "branch"), /ultimate\/another-/);
	});
});
