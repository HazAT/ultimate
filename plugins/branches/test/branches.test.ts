// Branches from start to landing, on a real server and real git repositories. A check waits on files the test writes,
// so what happens during one is exact.
import assert from "node:assert/strict";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { appears, commit, git, read, World } from "./world.ts";

let w: World;
/** `main` before anything lands. */
let before: string;
const main = () => git(w.source, "rev-parse", "main");

/** The check: counts its runs, holds while `hold` is there, and fails for a file saying "bad". */
const CHECK = [
	'echo run >> "$BASE/runs"',
	'while [ -e "$BASE/hold" ]; do sleep 0.05; done',
	'! grep -q bad file.txt || { echo "file.txt is bad"; exit 1; }',
	// Its last pipeline: `yes` ends by SIGPIPE once `head` has read a line, which passes; a `false` before a pipe fails.
	"if grep -q piped file.txt; then false | tail -1; else yes | head -1; fi",
].join("; ");
const runs = () => (existsSync(join(w.base, "runs")) ? read(w.base, "runs").trim().split("\n").length : 0);

beforeEach(async () => {
	w = new World();
	await w.open([`BASE='${w.base}'; ${CHECK}`]);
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
	it("lands the submitted commit and tells the starter once", async () => {
		const { session, worktree } = await w.started();
		writeFileSync(join(w.base, "hold"), "");
		const submitted = commit(worktree, "file.txt", "two\n");
		assert.equal((await w.submit(session)).commit, submitted);
		await appears(join(w.base, "runs"));
		await assert.rejects(w.submit(session, "submit-2"), /still landing/);
		// Committed after the submission: not part of it.
		commit(worktree, "later.txt", "later\n");
		rmSync(join(w.base, "hold"));
		const { last } = await w.branch("the landing", ({ state }) => state === "landed");
		assert.equal(main(), last?.landed);
		assert.equal(git(w.source, "rev-parse", "main^2"), submitted);
		assert.equal(read(w.source, "file.txt"), "two\n");
		assert.equal(git(w.source, "status", "--porcelain"), "");
		const told = await w.inputs(w.starter, /landed on main/);
		assert.equal(told.length, 1);
	});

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

	it("leaves main alone when a check fails, and tells the branch with its output", async () => {
		const { session, worktree } = await w.started();
		commit(worktree, "file.txt", "bad\n");
		await w.submit(session);
		await notLanded(session, /the check failed/);
		await w.inputs(session, /file\.txt is bad/);
	});

	it("leaves main alone when a command before a pipe fails", async () => {
		const { session, worktree } = await w.started();
		commit(worktree, "file.txt", "piped\n");
		await w.submit(session);
		await notLanded(session, /the check failed/);
		await w.inputs(session, /A command before a pipe failed \(exit 1\)/);
	});

	it("leaves main alone on a conflict, and tells the branch", async () => {
		const { session, worktree } = await w.started();
		commit(worktree, "file.txt", "theirs\n");
		before = commit(w.source, "file.txt", "ours\n");
		await w.submit(session);
		await notLanded(session, /conflicts with main in file\.txt/);
	});

	it("stops a check once another lander moved main, and lands on the new main", async () => {
		const { session, worktree } = await w.started();
		commit(worktree, "file.txt", "two\n");
		writeFileSync(join(w.base, "hold"), "");
		await w.submit(session);
		await appears(join(w.base, "runs"));
		const theirs = commit(w.source, "theirs.txt", "theirs\n");
		// The first check never ends by itself: it is held until the second one runs.
		while (runs() < 2) await new Promise((next) => setTimeout(next, 50));
		rmSync(join(w.base, "hold"));
		const { last } = await w.branch("the landing", ({ state }) => state === "landed");
		assert.equal(main(), last?.landed);
		git(w.source, "merge-base", "--is-ancestor", theirs, "main");
		assert.equal(runs(), 2);
		assert.equal(git(w.source, "status", "--porcelain"), "");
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

describe("a server restart", () => {
	it("during a check lands the submission once", async () => {
		const { session, worktree } = await w.started();
		commit(worktree, "file.txt", "two\n");
		writeFileSync(join(w.base, "hold"), "");
		await w.submit(session);
		await appears(join(w.base, "runs"));
		w.server = await w.server.restart(context);
		rmSync(join(w.base, "hold"));
		await w.branch("the landing", ({ state }) => state === "landed");
		assert.equal(runs(), 2);
		assert.equal(read(w.source, "file.txt"), "two\n");
		assert.equal((await w.inputs(w.starter, /landed on main/)).length, 1);
	});
});
