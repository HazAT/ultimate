// The clone a branch has on another machine, by itself: what it holds, how its commits come back, and how it goes.
import assert from "node:assert/strict";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	readFileSync,
	realpathSync,
	renameSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { Away, CLONES, Clone, type Where } from "../elsewhere.ts";
import { clones, cut, cutAndNoticed, holdGit, home, machine, main, open, REAL_GIT, refs, w } from "./box.ts";
import { appears, commit, git, newRepository, read } from "./world.ts";

afterEach(() => w.close());

describe("a clone", () => {
	let where: Where;
	let path: string;
	const base = () => git(w.source, "rev-parse", "refs/heads/main");
	const clone = <T>(work: (clone: Clone) => Promise<T>): Promise<T> =>
		w.asServer((ctx) => work(new Clone(w.server.host, where, ctx)));
	const note = async () => {};
	const holds = () => clone((c) => c.holds({ target: "main", aim: "main" }));
	const kept = async (why: RegExp, discardable = true) => {
		const { reason, work } = await holds();
		assert.match(reason, why);
		assert.equal(work !== "", discardable, reason);
		return work;
	};

	beforeEach(async () => {
		await open([]);
		const gitBranch = "ultimate/one";
		where = {
			project: w.project,
			machine,
			worktree: `${CLONES}/${w.repository}/one`,
			folder: w.source,
			gitBranch,
			base: base(),
			taken: [],
			whole: true,
		};
		path = join(clones(), "one");
		await clone((c) => c.make("main", []));
	});

	it("holds what isn't on the target, and nothing once all of it is", async () => {
		assert.deepEqual(await holds(), { tip: base(), reason: "", work: "" });
		writeFileSync(join(path, "new.txt"), "a\n");
		const seen = await kept(/aren't committed:\n\?\? new\.txt/);
		writeFileSync(join(path, "new.txt"), "b\n");
		assert.notEqual(await kept(/new\.txt/), seen);
		git(path, "add", "new.txt");
		git(path, "stash", "--quiet");
		writeFileSync(join(path, "file.txt"), "stashed\n");
		git(path, "stash", "--quiet");
		assert.equal((await holds()).reason.match(/ on ultimate\/one: /g)?.length, 3);
		await kept(/commits that aren't on main/);
		git(path, "stash", "clear");
		git(path, "checkout", "--quiet", "--detach");
		commit(path, "file.txt", "detached\n");
		await kept(/change file\.txt/);
		git(path, "checkout", "--quiet", "ultimate/one");
		git(path, "branch", "side", "HEAD@{1}");
		await kept(/change file\.txt/);
		git(path, "branch", "-D", "side");
		assert.equal((await holds()).reason, "");
		// Submitted, not landed, and its clone gone: this device still has it.
		commit(path, "file.txt", "two\n");
		await clone((c) => c.bringBack(note));
		rmSync(path, { recursive: true });
		await kept(/change file\.txt/);
	});

	it("holds git repositories inside it, which a person can't discard from here", async () => {
		commit(path, ".gitignore", "tmp/\n");
		await clone((c) => c.bringBack(note));
		git(w.source, "merge", "--quiet", "--ff-only", "ultimate/one");
		assert.equal((await holds()).reason, "");
		const upstream = join(w.base, "upstream");
		newRepository(upstream);
		const lib = join(path, "tmp", "a lib");
		git(w.base, "clone", "--quiet", upstream, lib);
		assert.equal((await holds()).reason, "");
		writeFileSync(join(lib, "file.txt"), "patched\n");
		await kept(/\ntmp\/a lib: +M file\.txt/, false);
		git(lib, "-c", "user.name=T", "-c", "user.email=t@t", "commit", "--quiet", "--all", "-m", "patch it");
		await kept(/\ntmp\/a lib: [0-9a-f]+ patch it/, false);
		writeFileSync(join(lib, ".git", "HEAD"), "");
		await kept(/\ntmp\/a lib: can't be read/, false);
		rmSync(lib, { recursive: true });
		git(path, "-c", "protocol.file.allow=always", "submodule", "--quiet", "add", upstream, "sub");
		git(path, "commit", "--quiet", "-m", "add sub");
		const sub = join(path, "sub");
		git(sub, "-c", "user.name=T", "-c", "user.email=t@t", "commit", "--quiet", "--allow-empty", "-m", "only here");
		git(path, "rm", "--quiet", "--force", "sub");
		git(path, "commit", "--quiet", "-m", "drop sub");
		await kept(/\n\.git\/modules\/sub: [0-9a-f]+ only here/, false);
		git(path, "worktree", "add", "--quiet", "--detach", join(w.base, "beside"));
		await kept(/other git worktrees made from it/, false);
		rmSync(join(path, ".git"), { recursive: true });
		await kept(/its folder is no git clone any more/, false);
	});

	it("holds commits of a repository whose objects are elsewhere, and all of them after an odd name", async () => {
		writeFileSync(join(path, ".git/info/exclude"), "tmp/\n");
		const linked = join(path, "tmp", "C:\\code", "linked");
		newRepository(linked);
		renameSync(join(linked, ".git/objects"), join(w.base, "objects"));
		symlinkSync(join(w.base, "objects"), join(linked, ".git/objects"));
		await kept(/\ntmp\/C:\\code\/linked: [0-9a-f]+ change file\.txt/, false);
		rmSync(linked, { recursive: true });
		const other = join(w.base, "other");
		newRepository(other);
		git(other, "worktree", "add", "--quiet", "--detach", join(path, "tmp/tree"));
		commit(join(path, "tmp/tree"), "file.txt", "detached\n");
		await kept(/\ntmp\/tree: [0-9a-f]+ change file\.txt/, false);
	});

	it("never takes the place of what a person did on its branch here", async () => {
		const sha = commit(path, "file.txt", "two\n");
		await clone((c) => c.bringBack(note));
		const beside = join(w.base, "beside");
		git(w.source, "worktree", "add", "--quiet", beside, "ultimate/one");
		commit(path, "file.txt", "three\n");
		await assert.rejects(
			clone((c) => c.bringBack(note)),
			/has your git branch checked out/,
		);
		await kept(/is checked out or being rebased/, false);
		git(beside, "checkout", "--quiet", "--detach");
		mkdirSync(join(w.source, ".git/worktrees/beside/rebase-merge"));
		writeFileSync(join(w.source, ".git/worktrees/beside/rebase-merge/head-name"), "refs/heads/ultimate/one\n");
		await assert.rejects(
			clone((c) => c.bringBack(note)),
			/or is rebasing it/,
		);
		rmSync(join(w.source, ".git/worktrees/beside/rebase-merge"), { recursive: true });
		git(beside, "checkout", "--quiet", "ultimate/one");
		const theirs = commit(beside, "mine.txt", "mine\n");
		git(w.source, "worktree", "remove", beside);
		await assert.rejects(
			clone((c) => c.bringBack(note)),
			/somebody committed on your git branch/,
		);
		assert.equal(git(w.source, "rev-parse", "ultimate/one"), theirs);
		git(w.source, "update-ref", "refs/heads/ultimate/one", sha);
		// Its own history written anew is no other work.
		git(path, "commit", "--quiet", "--amend", "-m", "again");
		const amended = git(path, "rev-parse", "HEAD");
		assert.equal(await clone((c) => c.bringBack(note)), amended);
		// Nor when the clone forgot the old one for good.
		git(path, "commit", "--quiet", "--amend", "-m", "once more");
		git(path, "reflog", "expire", "--expire=now", "--expire-unreachable=now", "--all");
		git(path, "gc", "--quiet", "--prune=now");
		await assert.rejects(
			clone((c) => c.bringBack(note)),
			/somebody committed/,
		);
		where = { ...where, taken: [amended] };
		assert.equal(await clone((c) => c.bringBack(note)), git(path, "rev-parse", "HEAD"));
	});

	it("comes back also where git's settings forbid local fetches", async () => {
		git(w.source, "config", "protocol.file.allow", "never");
		const sha = commit(path, "file.txt", "two\n");
		assert.equal(await clone((c) => c.bringBack(note)), sha);
		assert.match((await holds()).reason, /commits that aren't on main/);
	});

	it("leaves the branch here alone when somebody takes it while the commits are on their way", async () => {
		commit(path, "file.txt", "two\n");
		const beside = join(w.base, "beside");
		for (const [meanwhile, why] of [
			[() => git(w.source, "worktree", "add", "--quiet", beside, "ultimate/one"), /checked out/],
			[
				() => commit(beside, "mine.txt", "mine\n") && git(beside, "checkout", "--quiet", "--detach"),
				/somebody committed/,
			],
		] as const) {
			holdGit("bundle");
			const taking = assert.rejects(
				clone((c) => c.bringBack(note)),
				why,
			);
			await appears(join(home, "at"));
			meanwhile();
			const theirs = git(w.source, "rev-parse", "ultimate/one");
			rmSync(join(home, "hold"));
			await taking;
			rmSync(join(home, "at"));
			assert.equal(git(w.source, "rev-parse", "ultimate/one"), theirs);
		}
	});

	it("gives no bundle that names the branch twice", async () => {
		const good = commit(path, "file.txt", "two\n");
		const tree = git(path, "rev-parse", "HEAD^{tree}");
		const bad = git(path, "commit-tree", tree, "-p", where.base, "-m", "bad");
		git(path, "branch", "bad", bad);
		const file = join(w.base, "twice");
		git(path, "bundle", "create", "--quiet", file, `^${where.base}`, "ultimate/one", "bad");
		const text = readFileSync(file, "latin1").replace("refs/heads/bad\n", "refs/heads/ultimate/one\n");
		assert.ok(text.split("refs/heads/ultimate/one\n").length === 3 && good !== bad);
		writeFileSync(file, text, "latin1");
		writeFileSync(
			join(home, "bin/git"),
			`#!/bin/sh\ncase " $* " in *" bundle "*) exec cat ${file};; esac\nexec ${REAL_GIT} "$@"\n`,
		);
		chmodSync(join(home, "bin/git"), 0o755);
		await assert.rejects(
			clone((c) => c.bringBack(note)),
			/other branches than its own/,
		);
		assert.equal(git(w.source, "rev-parse", "ultimate/one"), where.base);
	});

	it("is looked at after a look that was cut off", async () => {
		writeFileSync(join(path, "new.txt"), "a\n");
		for (const left of ["look", "look.lock"]) writeFileSync(join(path, ".git", left), "");
		await kept(/new\.txt/);
	});

	it("gives no bundle that leaves out objects, also to a repository that is a partial clone", async () => {
		git(w.source, "config", "remote.origin.promisor", "true");
		git(w.source, "config", "remote.origin.url", "/nowhere");
		git(w.source, "config", "extensions.partialClone", "origin");
		git(w.source, "config", "core.repositoryFormatVersion", "1");
		commit(path, "file.txt", "two\n");
		const real = `${REAL_GIT} -C "$PWD" bundle create --quiet - --filter=blob:none "^${where.base}" ultimate/one`;
		writeFileSync(
			join(home, "bin/git"),
			`#!/bin/sh\ncase " $* " in *" bundle "*) exec ${real};; esac\nexec ${REAL_GIT} "$@"\n`,
		);
		chmodSync(join(home, "bin/git"), 0o755);
		await assert.rejects(
			clone((c) => c.bringBack(note)),
			/leaves out objects/,
		);
		assert.equal(git(w.source, "rev-parse", "ultimate/one"), where.base);
	});

	it("can't be made of a shallow repository, or where commands can't run, and says so", async () => {
		writeFileSync(join(w.source, ".git/shallow"), `${where.base}\n`);
		await assert.rejects(
			clone((c) => c.make("main", [])),
			/is a shallow clone/,
		);
		rmSync(join(w.source, ".git/shallow"));
		await cutAndNoticed();
		writeFileSync(join(home, "shell-less"), "");
		await assert.rejects(
			clone((c) => c.make("main", [])),
			/its machine can't run commands/,
		);
		where = { ...where, whole: false };
		await clone((c) => c.setAside());
		await clone((c) => c.clear(where.base));
		assert.deepEqual([existsSync(path), refs()], [false, ["refs/heads/main"]]);
	});

	it("keeps what a submodule's removed repository left", async () => {
		newRepository(join(path, "app"));
		git(path, "add", "--all");
		git(path, "commit", "--quiet", "-m", "add app");
		await clone((c) => c.bringBack(note));
		git(w.source, "merge", "--quiet", "--ff-only", "ultimate/one");
		rmSync(join(path, "app", ".git"), { recursive: true });
		await kept(/\napp: files that git takes for a submodule's/, false);
	});

	it("gives only its own branch, whole and checked by git", async () => {
		git(path, "checkout", "--quiet", "-b", "other");
		commit(path, "other.txt", "other\n");
		git(path, "update-ref", "refs/heads/main", "HEAD");
		git(path, "tag", "evil");
		git(path, "checkout", "--quiet", "ultimate/one");
		const sha = commit(path, "file.txt", "two\n");
		const before = main();
		const config = read(w.source, ".git/config");
		assert.equal(await clone((c) => c.bringBack(note)), sha);
		assert.deepEqual([main(), refs()], [before, ["refs/heads/main", "refs/heads/ultimate/one"]]);
		assert.equal(read(w.source, ".git/config"), config);
		assert.equal(existsSync(join(w.source, ".git/FETCH_HEAD")), false);
		// A tree that names `.git`.
		const blob = git(path, "rev-parse", "HEAD:file.txt");
		const tree = Buffer.concat([Buffer.from("100644 .git\0"), Buffer.from(blob, "hex")]);
		writeFileSync(join(w.base, "tree"), tree);
		const bad = git(path, "hash-object", "-t", "tree", "-w", "--literally", join(w.base, "tree"));
		git(path, "update-ref", "refs/heads/ultimate/one", git(path, "commit-tree", bad, "-p", sha, "-m", "bad"));
		await assert.rejects(
			clone((c) => c.bringBack(note)),
			/\.git/,
		);
		assert.equal(git(w.source, "rev-parse", "ultimate/one"), sha);
	});

	it("is moved aside in one step, put back, and cleared with what is beside it", async () => {
		await clone((c) => c.setAside());
		assert.deepEqual([existsSync(path), await clone((c) => c.isAside())], [false, true]);
		await clone((c) => c.putBack());
		assert.equal(existsSync(path), true);
		await assert.rejects(
			clone((c) => c.clear(where.base)),
			/is there again/,
		);
		await clone((c) => c.setAside());
		const late = commit(w.source, "late.txt", "late\n");
		git(w.source, "update-ref", "refs/heads/ultimate/one", late);
		await assert.rejects(
			clone((c) => c.clear(where.base)),
			/could not be deleted/,
		);
		assert.equal(await clone((c) => c.isAside()), true);
		await clone((c) => c.clear(late));
		assert.deepEqual([existsSync(clones()), refs()], [false, ["refs/heads/main"]]);
	});

	it("tells a machine out of reach, or not loaded yet, from one that was removed", async () => {
		cut();
		writeFileSync(join(home, "away"), "");
		await assert.rejects(
			clone((c) => c.place()),
			Away,
		);
		rmSync(join(home, "away"));
		writeFileSync(join(home, "unloaded"), "");
		w.server = await w.server.restart(context);
		await assert.rejects(
			clone((c) => c.place()),
			Away,
		);
		rmSync(join(home, "unloaded"));
		w.server = await w.server.restart(context);
		assert.equal(await clone((c) => c.place()), realpathSync(path));
		await w.asServer(async (ctx) => (await ctx.get(Things, {})).remove({ thing: machine as never }, ctx));
		await assert.rejects(
			clone((c) => c.place()),
			(error: Error) => {
				assert.match(error.message, /^its machine isn't there any more$/);
				return !(error instanceof Away);
			},
		);
	});
});
