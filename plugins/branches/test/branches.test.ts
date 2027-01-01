// Branches from start to landing, on a real server and real git repositories: what the model of `landings.test.ts` leaves
// out, a start, refusals and what git refuses.
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { commit, git, read, World } from "./world.ts";

let w: World;
/** `main` before anything lands. */
let before: string;
const main = () => git(w.source, "rev-parse", "main");

/** The check: its last pipeline, where `yes` ends by SIGPIPE once `head` has read a line, which passes; a `false` before a pipe fails. */
const CHECK = "if grep -q piped file.txt; then false | tail -1; else yes | head -1; fi";

beforeEach(async () => {
	w = new World();
	await w.open([CHECK]);
	before = main();
});
afterEach(() => w.close());

/** The submission did not land: `main` as it was, and the branch's session told why. */
async function notLanded(session: Awaited<ReturnType<World["started"]>>["session"], why: RegExp): Promise<void> {
	const { last } = await w.branch("the failure", ({ state }) => state === "failed");
	assert.equal(last?.outcome, "failed");
	assert.match(last.reason, why);
	await w.inputs(session, why);
	assert.equal(main(), before);
}

describe("start", () => {
	it("makes one worktree and one session working in it, also when the call is repeated", async () => {
		const { session, worktree } = await w.started();
		const again = await w.call(w.starter, (work, ctx) =>
			work.start({ title: "Change it", prompt: "Do it", why: "To try it.", call: "start-1" }, ctx),
		);
		assert.equal(again.session, session);
		assert.equal(await w.folderOf(session), worktree);
		assert.deepEqual((await w.sessions()).toSorted(), [w.starter, session].toSorted());
		assert.equal(git(w.source, "worktree", "list").split("\n").length, 2);
		assert.match(git(worktree, "branch", "--show-current"), /^ultimate\/change-it-/);
		assert.equal((await w.inputs(session, /Do: Change it/)).length, 1);
	});
});

describe("submit", () => {
	it("refuses uncommitted work, nothing new, and a session that is no branch", async () => {
		const { session, worktree } = await w.started();
		await assert.rejects(w.submit(session, "a"), /nothing to land/);
		writeFileSync(join(worktree, "file.txt"), "two\n");
		await assert.rejects(w.submit(session, "b"), /aren't committed/);
		await assert.rejects(w.submit(w.starter, "c"), /no branch of this repository/);
	});

	it("says that the worktree is gone", async () => {
		const { session, worktree } = await w.started();
		rmSync(worktree, { recursive: true });
		await assert.rejects(w.submit(session), /the folder .* isn't there/);
	});

	it("leaves main alone when a command before a pipe fails", async () => {
		const { session, worktree } = await w.started();
		commit(worktree, "file.txt", "piped\n");
		await w.submit(session);
		await notLanded(session, /the check failed/);
		await w.inputs(session, /A command before a pipe failed \(exit 1\)/);
	});

	it("never overwrites an uncommitted change in the source checkout", async () => {
		const { session, worktree } = await w.started();
		commit(worktree, "file.txt", "two\n");
		writeFileSync(join(w.source, "file.txt"), "mine\n");
		await w.submit(session);
		await notLanded(session, /could not be moved/);
		const told = (await w.inputs(session, /could not be moved/)).join();
		assert.equal(told.includes(w.source), false);
		assert.equal(read(w.source, "file.txt"), "mine\n");
		assert.equal(git(w.source, "status", "--porcelain"), "M file.txt");
	});

	it("names no other worktree the target is checked out in", async () => {
		const other = join(w.base, "owners-other-tree");
		git(w.source, "checkout", "--quiet", "-b", "dev");
		git(w.source, "worktree", "add", "--quiet", other, "main");
		const { session, worktree } = await w.started();
		commit(worktree, "file.txt", "two\n");
		writeFileSync(join(other, "file.txt"), "mine\n");
		await w.submit(session);
		await notLanded(session, /could not be moved/);
		const told = (await w.inputs(session, /could not be moved/)).join();
		assert.equal(told.includes("owners-other-tree"), false);
		assert.equal(read(other, "file.txt"), "mine\n");
	});
});
