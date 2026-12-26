// A branch on another machine: a real server and git, and pi-env's daemon with a home of its own as the machine, which
// is how Pi Roam reaches one over SSH (`box`). Over real SSH: `scripts/lab check elsewhere`.
import assert from "node:assert/strict";
import { existsSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { person } from "@earendil-works/pi-roam/v1/testing";
import type { LandingInput } from "../request.ts";
import { clones, cut, holdGit, home, main, open, refs, started, w, waits } from "./box.ts";
import { appears, commit, git, read } from "./world.ts";

afterEach(() => w.close());

describe("a branch on another machine", () => {
	beforeEach(() =>
		open(["! grep bad file.txt"], {
			setup: ["echo set up >setup.log", 'echo setup.log >>"$(git rev-parse --git-path info/exclude)"'],
		}),
	);

	it("works in a whole clone there, lands here, and leaves nothing on either side", async () => {
		const { session, clone } = await started();
		assert.equal(await w.folderOf(session), realpathSync(clone));
		assert.deepEqual([git(clone, "remote"), git(clone, "rev-parse", "main")], ["", main()]);
		assert.equal(git(clone, "config", "user.email"), "test@example.com");
		assert.equal(read(clone, "setup.log"), "set up\n");
		assert.equal(git(w.source, "worktree", "list").split("\n").length, 1);
		await assert.rejects(w.submit(session, "a"), /nothing to land/);
		writeFileSync(join(clone, "file.txt"), "two\n");
		await assert.rejects(w.submit(session, "b"), /aren't committed/);
		const sha = commit(clone, "file.txt", "two\n");
		// Anything else in the clone is not looked at here.
		git(clone, "tag", "mine");
		git(clone, "tag", "-d", "mine");
		assert.equal((await w.submit(session, "c")).commit, sha);
		await w.branch("the cleanup", ({ cleanup }) => cleanup.state === "done");
		assert.deepEqual(
			[git(w.source, "rev-parse", "main^2"), read(w.source, "file.txt"), refs()],
			[sha, "two\n", ["refs/heads/main"]],
		);
		assert.equal(existsSync(clones()), false);
		assert.equal(await w.archived(session), true);
	});

	it("gets the newer target with a refusal, merges it and lands", async () => {
		const { session, clone } = await started();
		commit(clone, "file.txt", "theirs\n");
		const newer = commit(w.source, "file.txt", "ours\n");
		await w.submit(session, "a");
		await w.inputs(session, /conflicts with main in file\.txt/);
		assert.equal(existsSync(`${clone}.back`), false);
		assert.equal(git(clone, "rev-parse", "main"), newer);
		assert.throws(() => git(clone, "merge", "--quiet", "main"));
		const merged = commit(clone, "file.txt", "both\n");
		await w.submit(session, "b");
		await w.branch("the landing", ({ state }) => state === "landed");
		assert.equal(git(w.source, "rev-parse", "main^2"), merged);
	});

	it("says it on the owner's request, and lands only after the yes", async () => {
		await person(w.server, { name: "Vic", in: [w.project], role: "viewer" }, context);
		const before = main();
		const { session, clone } = await started();
		const sha = commit(clone, "file.txt", "two\n");
		await w.submit(session);
		const [view] = await w.asked(w.owner);
		const input = view!.input as LandingInput;
		assert.deepEqual([input.machine, input.commit, input.count, main()], ["Box", sha, 1, before]);
		await w.reply(w.owner, view!.request);
		await w.branch("the landing", ({ state }) => state === "landed");
		assert.equal(git(w.source, "rev-parse", "main^2"), sha);
	});

	it("starts only on a machine its agents may work on", async () => {
		const start = (on: string) =>
			w.call(w.starter, (work, ctx) => work.start({ title: "No", prompt: "No", call: on, machine: on }, ctx));
		await assert.rejects(start("Elsewhere"), /no machine “Elsewhere” here/);
		await w.edit((edit, ctx) => edit.configure({ isolate: false }, ctx));
		await assert.rejects(start("Box"), /not on another machine/);
		await w.edit((edit, ctx) => edit.configure({ isolate: true }, ctx));
		const { worktree } = await w.started("Here", "here", undefined, "This device");
		assert.ok(existsSync(worktree));
		assert.equal((await w.branch("it", () => true)).machine, "");
	});
});

describe("a connection that breaks", () => {
	it("while the clone is made has it made anew", async () => {
		const short = {
			"const ENDED = 35_000;": "const ENDED = 2_000;",
			"const AGAIN = 10_000;": "const AGAIN = 1_000;",
		};
		await open([], { edit: waits("elsewhere.ts", short) });
		holdGit("clone");
		const starting = started();
		await appears(join(home, "at"));
		cut();
		rmSync(join(home, "hold"));
		await w.branch("it waiting", ({ problem }) => /can't be reached now/.test(problem));
		const { clone } = await starting;
		assert.deepEqual([git(clone, "status", "--porcelain"), git(clone, "rev-parse", "HEAD")], ["", main()]);
		assert.equal((await w.branch("it", () => true)).problem, "");
	});

	it("while the commits come back has the agent submit again; one still there is no lock", async () => {
		await open([]);
		const { session, clone } = await started();
		const sha = commit(clone, "file.txt", "two\n");
		holdGit("bundle");
		const first = assert.rejects(w.submit(session, "a"), /could not be reached from here just now: submit again/);
		await appears(join(home, "at"));
		cut();
		await first;
		rmSync(join(home, "hold"));
		await w.submit(session, "b");
		await w.branch("the landing", ({ state }) => state === "landed");
		assert.equal(git(w.source, "rev-parse", "main^2"), sha);
	});
});

it("discards on another machine exactly what was shown", async () => {
	await open([]);
	const { session, clone } = await started();
	writeFileSync(join(clone, "notes.txt"), "mine\n");
	await w.call(session, (work, ctx) => work.conclude({ note: "No" }, ctx));
	const isKept = () => w.branch("it kept", ({ cleanup }) => cleanup.state === "kept");
	const first = await isKept();
	const discard = (work: string) => w.finish((finish, ctx) => finish.discard({ branch: first.branch, work }, ctx));
	writeFileSync(join(clone, "notes.txt"), "more\n");
	await discard(first.cleanup.work);
	await w.branch("it kept anew", ({ cleanup }) => cleanup.state === "kept" && cleanup.work !== first.cleanup.work);
	assert.equal(read(clone, "notes.txt"), "more\n");
	await discard((await isKept()).cleanup.work);
	await w.branch("the cleanup", ({ cleanup }) => cleanup.state === "done");
	assert.deepEqual([existsSync(clone), refs()], [false, ["refs/heads/main"]]);
});

it("tells the starter what is left there once its machine is back, and remembers a discard meanwhile", async () => {
	const short = { "const AWAY_FOR = 2 * 60_000;": "const AWAY_FOR = 2_000;" };
	await open([], { edit: waits("cleanup.ts", short) });
	const { session, clone } = await started();
	writeFileSync(join(clone, "notes.txt"), "mine\n");
	const goes = (away: boolean) => {
		if (!away) return rmSync(join(home, "away"));
		writeFileSync(join(home, "away"), "");
		cut();
	};
	goes(true);
	await w.call(session, (work, ctx) => work.conclude({ note: "No" }, ctx));
	const row = await w.branch("it away", ({ cleanup }) => cleanup.reason.includes("can't be reached"));
	await w.inputs(w.starter, /kept: its machine can't be reached now/);
	goes(false);
	const { cleanup } = await w.branch("it kept", ({ cleanup }) => cleanup.work !== "");
	await w.inputs(w.starter, /kept: it has changes that aren't committed/);
	goes(true);
	await w.finish((finish, ctx) => finish.discard({ branch: row.branch, work: cleanup.work }, ctx));
	await w.branch("it away again", ({ cleanup }) => cleanup.reason.includes("can't be reached"));
	goes(false);
	await w.branch("the cleanup", ({ cleanup }) => cleanup.state === "done");
	assert.equal(existsSync(clone), false);
});

it("takes a branch whose history was cleaned after a submission that was refused", async () => {
	await open([]);
	await w.edit((edit, ctx) =>
		edit.configure({ checks: [`while [ -e '${w.base}/wait' ]; do sleep 0.05; done; false`] }, ctx),
	);
	writeFileSync(join(w.base, "wait"), "");
	const { session, clone } = await started();
	commit(clone, "file.txt", "two\n");
	await w.submit(session, "a");
	commit(clone, "secret.txt", "secret\n");
	await assert.rejects(w.submit(session, "b"), /still landing/);
	rmSync(join(w.base, "wait"));
	await w.branch("the refusal", ({ state }) => state === "failed");
	git(clone, "reset", "--quiet", "--hard", "HEAD~2");
	const clean = commit(clone, "file.txt", "clean\n");
	git(clone, "reflog", "expire", "--expire=now", "--expire-unreachable=now", "--all");
	git(clone, "gc", "--quiet", "--prune=now");
	assert.equal((await w.submit(session, "c")).commit, clean);
});
