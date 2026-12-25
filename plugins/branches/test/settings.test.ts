// What an owner sets: isolation off, where worktrees go, limits, the push; who may set it.
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { person } from "@earendil-works/pi-roam/v1/testing";
import type { RepositoryInput } from "../contract.ts";
import { push } from "../git.ts";
import { commit, git, read, World } from "./world.ts";

describe("settings", () => {
	let w: World;
	beforeEach(() => {
		w = new World();
	});
	afterEach(() => w.close());

	const cleaned = () => w.branch("the cleanup", ({ cleanup }) => cleanup.state === "done");

	it("without isolation a branch works in the folder, has nothing to land and leaves it alone", async () => {
		await w.open([], { isolate: false });
		const { session, worktree } = await w.started();
		assert.equal(worktree, "");
		assert.equal(await w.folderOf(session), w.source);
		assert.equal(git(w.source, "branch", "--format=%(refname:short)"), "main");
		writeFileSync(join(w.source, "file.txt"), "two\n");
		await assert.rejects(w.submit(session), /there is nothing to land/);
		await w.call(session, (work, ctx) => work.conclude({ note: "Changed file.txt" }, ctx));
		assert.equal((await cleaned()).state, "closed");
		await w.inputs(w.starter, /concluded without a landing: Changed file\.txt/);
		assert.equal(await w.archived(session), true);
		assert.equal(read(w.source, "file.txt"), "two\n");
	});

	it("puts worktrees where the owner says, with the prefix, and refuses what git doesn't take", async () => {
		await w.open(["true"], { prefix: "agents/" });
		const set = (changes: Partial<Omit<RepositoryInput, "folder">>) =>
			w.edit((edit, ctx) => edit.configure(changes, ctx));
		await assert.rejects(set({ prefix: "a..b/" }), /no branch name can start with/);
		await assert.rejects(set({ target: "gone" }), /there is no branch gone/);
		await assert.rejects(set({ push: "origin" }), /there is no remote origin/);
		const trees = join(w.base, "trees");
		await set({ worktrees: trees });
		const { session, worktree } = await w.started();
		assert.equal(worktree.startsWith(`${trees}/change-it-`), true);
		assert.match(git(worktree, "branch", "--show-current"), /^agents\/change-it-/);
		// Changed later, it is for the next branches.
		await set({ worktrees: "", prefix: "x/" });
		commit(worktree, "file.txt", "two\n");
		await w.submit(session);
		await cleaned();
		assert.equal(existsSync(worktree), false);
		assert.equal(git(w.source, "branch", "--format=%(refname:short)"), "main");
	});

	it("a setup that fails leaves no worktree and no git branch", async () => {
		await w.open([], { setup: ["echo no network; exit 3"] });
		await w.call(w.starter, (work, ctx) => work.start({ title: "Change it", prompt: "Do", call: "a" }, ctx));
		const row = await w.branch("the failure", ({ state }) => state === "failed");
		assert.match(row.problem, /setup command failed[\s\S]*no network/);
		await w.branch("the cleanup", ({ cleanup }) => cleanup.state === "done");
		assert.equal(existsSync(row.worktree), false);
		assert.equal(git(w.source, "branch", "--format=%(refname:short)"), "main");
		await w.inputs(w.starter, /could not start/);
	});

	it("pushes the target after a landing, and says when the remote refuses; never forced", async () => {
		await w.open(["true"]);
		const remote = join(w.base, "remote.git");
		git(w.base, "init", "--quiet", "--bare", "-b", "main", remote);
		git(w.source, "remote", "add", "origin", remote);
		git(w.source, "push", "--quiet", "origin", "main");
		await w.edit((edit, ctx) => edit.configure({ push: "origin" }, ctx));
		const one = await w.started();
		const first = commit(one.worktree, "file.txt", "two\n");
		await w.submit(one.session);
		assert.deepEqual((await cleaned()).last?.push, { state: "pushed", reason: "" });
		assert.equal(git(remote, "rev-parse", "main^2"), first);
		// Someone else pushed meanwhile.
		const clone = join(w.base, "clone");
		git(w.base, "clone", "--quiet", remote, clone);
		git(clone, "config", "user.name", "Test");
		git(clone, "config", "user.email", "test@example.com");
		const theirs = commit(clone, "theirs.txt", "theirs\n");
		git(clone, "push", "--quiet", "origin", "main");
		const two = await w.started("Second", "start-2");
		const second = commit(two.worktree, "file.txt", "three\n");
		await w.submit(two.session);
		const { state, last } = await w.branch("the second", ({ cleanup }) => cleanup.state === "done", "Second");
		assert.equal(state, "landed");
		assert.equal(git(w.source, "rev-parse", "main^2"), second);
		assert.equal(last?.push.state, "failed");
		assert.match(last?.push.reason ?? "", /rejected/);
		assert.equal(git(remote, "rev-parse", "main"), theirs);
		await w.inputs(w.starter, /It was not pushed: /);
	});

	it("counts a landing as pushed when a later one of another lander is on the remote already", async () => {
		await w.open([]);
		const remote = join(w.base, "remote.git");
		git(w.base, "init", "--quiet", "--bare", "-b", "main", remote);
		git(w.source, "remote", "add", "origin", remote);
		const ours = commit(w.source, "file.txt", "two\n");
		const later = commit(w.source, "later.txt", "later\n");
		git(w.source, "push", "--quiet", "origin", "main");
		const to = { remote: "origin", commit: ours, target: "main" };
		assert.equal(await push(w.source, to, new AbortController().signal), "");
		assert.equal(git(remote, "rev-parse", "main"), later);
		// Not where it is pushed to, though it is where fetches come from.
		git(w.source, "remote", "set-url", "--push", "origin", remote);
		git(w.source, "remote", "set-url", "--add", "--push", "origin", join(w.base, "nowhere.git"));
		assert.notEqual(await push(w.source, to, new AbortController().signal), "");
	});

	it("follow the project's roles: a Viewer reads, an Editor finishes, an Admin configures", async () => {
		await w.open([]);
		const { branch } = await w.started().then(() => w.branch("it", () => true));
		const as = (name: string, role: "viewer" | "participant" | "editor" | "admin") =>
			person(w.server, { name, in: [w.project], role }, context);
		const [viewer, participant, editor, admin] = [
			await as("Vic", "viewer"),
			await as("Pam", "participant"),
			await as("Edi", "editor"),
			await as("Ada", "admin"),
		];
		assert.deepEqual(await w.ticks(viewer), ["read"]);
		assert.deepEqual(await w.ticks(participant), ["read"]);
		assert.deepEqual(await w.ticks(editor), ["read", "finish"]);
		assert.deepEqual(await w.ticks(admin), ["read", "finish", "edit"]);
		await w.edit((edit, ctx) => edit.configure({ checks: [{ command: "true", minutes: 5 }] }, ctx), admin);
		await w.finish((finish, ctx) => finish.conclude({ branch, note: "Not needed" }, ctx), editor);
		await cleaned();
	});
});
