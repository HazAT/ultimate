// Cleaning up finished branches, the steps alone, on a real git repository and with rows in memory, cut off after every one
// of them. On a real server: `finished.test.ts`.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readlinkSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	type SessionId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { isGone } from "../../shared/errors.ts";
import { ACTS, type CleanupRows, cleanUp, type Finished } from "../cleanup.ts";
import type { BranchId } from "../contract.ts";
import { commit, git, newRepository } from "./world.ts";

class Crash extends Error {}

describe("a cleanup's steps", () => {
	let base: string;
	let source: string;
	let worktree: string;
	let row: Finished;
	let state: "waiting" | "removing" | "kept" | "done";
	let kept: string;
	let work: string;
	let archived: boolean;
	/** The step after which the server dies; steps count acts and row writes alike. */
	let crashAt: number;
	let steps: string[];

	beforeEach(() => {
		base = realpathSync(mkdtempSync(join(tmpdir(), "ultimate-cleanup-")));
		source = join(base, "source");
		worktree = join(base, "trees", "one");
		newRepository(source);
		git(source, "worktree", "add", "--quiet", "-b", "ultimate/one", worktree);
		row = {
			branch: "one" as BranchId,
			folder: source,
			target: "main",
			aim: "main",
			project: "project" as WorkspaceId,
			session: "session" as SessionId,
			gitBranch: "ultimate/one",
			worktree,
			removing: false,
			tip: "",
			discard: "",
		};
		state = "waiting";
		archived = false;
		crashAt = Number.POSITIVE_INFINITY;
		steps = [];
	});
	afterEach(() => rmSync(base, { recursive: true, force: true }));

	/** One run of the job; answers whether it got to its end. */
	async function run(): Promise<boolean> {
		const dying = new AbortController();
		const ctx = { ...context, abortSignal: dying.signal } as Ctx<PiRoamPrincipal>;
		const step = async <T>(name: string, act: () => T | Promise<T>): Promise<T> => {
			const answer = await act();
			steps.push(name);
			if (steps.length === crashAt) {
				dying.abort();
				throw new Crash();
			}
			return answer;
		};
		const rows: CleanupRows = {
			get: async () => (state === "waiting" || state === "removing" ? row : undefined),
			removing: (tip) =>
				step("removing", () => {
					state = "removing";
					row = { ...row, removing: true, tip };
				}),
			kept: (reason, of) =>
				step("kept", () => {
					state = "kept";
					kept = reason;
					work = of;
				}),
			done: () =>
				step("done", () => {
					state = "done";
				}),
		};
		const acts: typeof ACTS = {
			// Ending a preview is the previews' own, safe to do again: no step here.
			preview: async () => {},
			idle: () => step("idle", () => {}),
			// Safe to do again, and looked at by its own test.
			leftovers: ACTS.leftovers,
			archive: () =>
				step("archive", () => {
					archived = true;
				}),
			back: (of, at) =>
				step("back", async () => {
					await ACTS.back({ ...of, session: null }, at);
					archived = false;
				}),
			holds: (of) => step("holds", () => ACTS.holds(of)),
			aside: (of) => step("aside", () => ACTS.aside(of)),
			clear: (of) => step("clear", () => ACTS.clear(of)),
		};
		try {
			await cleanUp(rows, acts, ctx);
			return true;
		} catch (error) {
			if (error instanceof Crash) return false;
			throw error;
		}
	}
	const branches = () => git(source, "branch", "--format=%(refname:short)");
	const removed = () => {
		assert.equal(state, "done");
		// Its session stays readable a while: the store archives it later.
		assert.equal(archived, false);
		assert.equal(existsSync(worktree), false);
		assert.equal(existsSync(`${worktree}.removed`), false);
		assert.equal(branches(), "main");
		assert.equal(git(source, "worktree", "list").split("\n").length, 1);
	};
	const again = (discard = "") => {
		state = "waiting";
		row = { ...row, removing: false, discard };
	};

	it("removes worktree and git branch once everything is on the target, cut off after any step", async () => {
		await run();
		removed();
		const all = steps.length;
		assert.deepEqual(steps, ["idle", "holds", "removing", "holds", "aside", "clear", "done"]);
		for (let at = 1; at <= all; at++) {
			git(source, "worktree", "add", "--quiet", "-b", "ultimate/one", worktree);
			again();
			archived = false;
			steps = [];
			crashAt = at;
			assert.equal(await run(), false);
			crashAt = Number.POSITIVE_INFINITY;
			assert.equal(await run(), true, `after ${steps[at - 1]}`);
			removed();
		}
	});

	it("ends what the session left running, detached and deaf to SIGTERM, and no person's terminal or other session's", async (t) => {
		const pidsOf = (name: string) =>
			existsSync(join(base, name)) ? readFileSync(join(base, name), "utf8").trim().split("\n").map(Number) : [];
		const runs = (pid: number) =>
			existsSync(`/proc/${pid}`) && !/\) Z /.test(readFileSync(`/proc/${pid}/stat`, "utf8"));
		// Read as they start, as `afterEach` deletes their files first.
		const started: number[] = [];
		t.after(() => {
			for (const pid of started)
				try {
					process.kill(pid, "SIGKILL");
				} catch (error) {
					if (!isGone(error)) throw error;
				}
		});
		// A session's worker in a group of its own, as a real one: in a scope of its own, as a Pi's are, so that it may make one.
		const worker = async (session: string, commands: readonly string[]) => {
			const child = spawn(
				"systemd-run",
				[
					"--user",
					"--scope",
					"--quiet",
					"--collect",
					process.execPath,
					join(import.meta.dirname, "session-worker.ts"),
					session,
					worktree,
				],
				// Not as arguments: systemd-run would expand their `$`.
				{ stdio: ["pipe", "pipe", "inherit"], env: { ...process.env, COMMANDS: JSON.stringify(commands) } },
			);
			t.after(() => child.stdin.end());
			await new Promise<void>((resolve, reject) => {
				child.stdout.on("data", (data) => String(data).includes("ready") && resolve());
				child.once("exit", (code) =>
					reject(new Error(`the session's worker ended with ${code}: it needs systemd's user manager`)),
				);
			});
			const group = readFileSync(`/proc/${child.pid}/cgroup`, "utf8");
			assert.match(group, /ultimate-memory-[^/]+\/session$/m, "the worker took a group of its own");
			return child;
		};
		const deeper = join(worktree, "app");
		mkdirSync(deeper);
		const away = (file: string) => `(cd /; exec sleep 300) & echo $! >> ${base}/${file}; exec sleep 300`;
		// As an agent starts servers by hand: with `setsid` and deaf to SIGTERM, one deeper, with `nohup`, with a plain `&`,
		// each with a child that went to /.
		await worker(row.session!, [
			`setsid bash -c 'trap "" TERM; echo $$ >> ${base}/ours; ${away("ours")}' </dev/null >/dev/null 2>&1 &`,
			`cd ${deeper} && setsid bash -c 'trap "" TERM; echo $$ >> ${base}/ours; ${away("ours")}' </dev/null >/dev/null 2>&1 &`,
			`nohup bash -c 'trap "" TERM; echo $$ >> ${base}/ours; ${away("ours")}' </dev/null >/dev/null 2>&1 &`,
			`bash -c 'echo $$ >> ${base}/ours; ${away("ours")}' </dev/null >/dev/null 2>&1 &`,
		]);
		started.push(...pidsOf("ours"));
		// Another session's server in the same worktree.
		await worker("another", [
			`setsid bash -c 'echo $$ >> ${base}/theirs; ${away("theirs")}' </dev/null >/dev/null 2>&1 &`,
		]);
		started.push(...pidsOf("theirs"));
		// A person's terminal in the worktree: its shell, a shell nested in it, a job of that inside, one elsewhere, and a
		// job detached with `setsid --fork --wait`, whose parent keeps the terminal.
		const outside = join(base, "elsewhere");
		mkdirSync(outside);
		const nested = join(base, "nested.sh");
		writeFileSync(
			nested,
			`sleep 300 & echo $! >> ${base}/person
(cd ${outside}; exec sleep 300) & echo $! >> ${base}/person
setsid --fork --wait bash -c 'echo $$ >> ${base}/person; exec sleep 300' </dev/null >/dev/null 2>&1 &
echo $$ >> ${base}/person
wait
`,
		);
		const terminal = spawn(
			"script",
			["-qec", `bash -c 'echo $$ >> ${base}/person; cd ${worktree} && bash ${nested}; wait'`, "/dev/null"],
			{
				cwd: worktree,
				stdio: "ignore",
			},
		);
		t.after(() => terminal.kill("SIGKILL"));
		while (pidsOf("person").length < 5) await new Promise((resolve) => setTimeout(resolve, 20));
		const ours = pidsOf("ours");
		const theirs = pidsOf("theirs");
		const person = pidsOf("person");
		started.push(...person);
		assert.equal(ours.length, 8);
		assert.equal(theirs.length, 2);
		// The detached job has no terminal, its parent has one.
		const field = (pid: number, at: number) =>
			Number(readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1]!.split(" ")[at]);
		const detached = person.find((pid) => field(pid, 4) === 0);
		assert.ok(detached !== undefined);
		assert.notEqual(field(field(detached, 1), 4), 0);
		assert.equal(readlinkSync(`/proc/${detached}/cwd`), worktree);
		await run();
		removed();
		assert.deepEqual(
			ours.map(runs),
			ours.map(() => false),
		);
		assert.deepEqual(theirs.map(runs), [true, true]);
		assert.deepEqual(
			person.map(runs),
			person.map(() => true),
		);
	});

	it("goes on where the clearing itself was cut off", async () => {
		row = { ...row, removing: true, tip: git(worktree, "rev-parse", "HEAD") };
		state = "removing";
		await ACTS.aside(row);
		git(source, "worktree", "remove", worktree);
		await run();
		removed();
	});

	it("keeps uncommitted changes, untracked files, unlanded commits and those of a detached HEAD", async () => {
		const keeps = async (why: RegExp) => {
			again();
			assert.equal(await run(), true);
			assert.equal(state, "kept");
			assert.match(kept, why);
			assert.equal(existsSync(worktree), true);
			assert.equal(branches(), "main\nultimate/one");
			assert.equal(archived, false);
		};
		writeFileSync(join(worktree, "file.txt"), "changed\n");
		await keeps(/aren't committed:\n M file\.txt/);
		git(worktree, "checkout", "--quiet", "file.txt");
		writeFileSync(join(worktree, "new.txt"), "new\n");
		git(source, "config", "status.showUntrackedFiles", "no");
		await keeps(/aren't committed:\n\?\? new\.txt/);
		rmSync(join(worktree, "new.txt"));
		commit(worktree, "file.txt", "two\n");
		await keeps(/aren't on main:\n[0-9a-f]+ change file\.txt/);
		git(source, "merge", "--quiet", "--ff-only", "ultimate/one");
		git(worktree, "checkout", "--quiet", "--detach");
		commit(worktree, "file.txt", "three\n");
		await keeps(/aren't on main:\n[0-9a-f]+ change file\.txt/);
	});

	it("keeps work that appears between the two looks", async () => {
		crashAt = 3; // removing
		await run();
		crashAt = Number.POSITIVE_INFINITY;
		commit(worktree, "file.txt", "two\n");
		await run();
		assert.equal(state, "kept");
		assert.equal(archived, false);
		assert.equal(existsSync(worktree), true);
	});

	it("discards exactly the work a person saw, cut off after any step, and nothing else", async () => {
		for (let at = 1; at <= 7; at++) {
			if (!existsSync(worktree)) git(source, "worktree", "add", "--quiet", "-b", "ultimate/one", worktree);
			commit(worktree, "file.txt", "two\n");
			writeFileSync(join(worktree, "new.txt"), "one\n");
			again();
			await run();
			assert.equal(state, "kept");
			const seen = work;
			// The same file listed, with other content.
			writeFileSync(join(worktree, "new.txt"), "other\n");
			again(seen);
			await run();
			assert.equal(state, "kept");
			assert.notEqual(work, seen);
			again(work);
			steps = [];
			crashAt = at;
			await run();
			crashAt = Number.POSITIVE_INFINITY;
			await run();
			removed();
		}
	});

	it("keeps a git repository made inside the worktree, though a commit pointing at it landed", async () => {
		const inside = join(worktree, "app");
		newRepository(inside);
		git(worktree, "add", "--all");
		git(worktree, "commit", "--quiet", "-m", "add app");
		git(source, "merge", "--quiet", "--ff-only", "ultimate/one");
		await run();
		assert.equal(state, "kept");
		assert.match(kept, /repositories inside with work on none of their remotes:\napp: [0-9a-f]+ change file\.txt/);
		const seen = work;
		writeFileSync(join(inside, "later.txt"), "later\n");
		again(seen);
		await run();
		assert.equal(state, "kept");
		assert.equal(existsSync(join(inside, "later.txt")), true);
		again(work);
		await run();
		assert.equal(state, "done");
	});

	it("keeps a repository in an ignored folder for its own work, not a clone that has none", async () => {
		writeFileSync(join(worktree, ".gitignore"), "tmp/\n");
		git(worktree, "add", "--all");
		git(worktree, "commit", "--quiet", "-m", "ignore tmp");
		git(source, "merge", "--quiet", "--ff-only", "ultimate/one");
		const upstream = join(base, "upstream");
		newRepository(upstream);
		const clone = join(worktree, "tmp", "deps", "lib");
		git(base, "clone", "--quiet", upstream, clone);
		const keeps = async (why: RegExp) => {
			again();
			await run();
			assert.equal(state, "kept");
			assert.match(kept, why);
		};
		writeFileSync(join(clone, "file.txt"), "patched\n");
		await keeps(/\ntmp\/deps\/lib: not committed:\s+M file\.txt/);
		git(clone, "-c", "user.name=T", "-c", "user.email=t@t", "commit", "--quiet", "--all", "-m", "patch it");
		await keeps(/\ntmp\/deps\/lib: [0-9a-f]+ patch it/);
		git(clone, "reset", "--quiet", "--hard", "origin/main");
		const own = join(worktree, "tmp", "app");
		newRepository(own);
		await keeps(/\ntmp\/app: [0-9a-f]+ change file\.txt/);
		rmSync(join(own, ".git", "HEAD"));
		await keeps(/\ntmp\/app: can't be read/);
		rmSync(own, { recursive: true });
		again();
		await run();
		removed();
	});

	it("keeps commits only a removed submodule's repository has, also once the worktree's folder is gone", async () => {
		const upstream = join(base, "upstream");
		newRepository(upstream);
		const lib = join(worktree, "lib");
		git(worktree, "-c", "protocol.file.allow=always", "submodule", "--quiet", "add", upstream, "lib");
		git(worktree, "commit", "--quiet", "-m", "add lib");
		git(lib, "checkout", "--quiet", "-b", "work");
		git(lib, "config", "user.name", "Test");
		git(lib, "config", "user.email", "test@example.com");
		commit(lib, "new.txt", "only here\n");
		git(lib, "checkout", "--quiet", "main");
		git(worktree, "rm", "--quiet", "--force", "lib");
		git(worktree, "commit", "--quiet", "-m", "drop lib");
		git(source, "merge", "--quiet", "--ff-only", "ultimate/one");
		await run();
		assert.match(kept, /\nsubmodule modules\/lib: [0-9a-f]+ change new\.txt/);
		rmSync(worktree, { recursive: true });
		again();
		await run();
		assert.equal(state, "kept");
		assert.match(kept, /\nsubmodule modules\/lib: /);
		again(work);
		await run();
		removed();
	});

	it("keeps files git takes for a submodule's, their own repository removed", async () => {
		newRepository(join(worktree, "app"));
		git(worktree, "add", "--all");
		git(worktree, "commit", "--quiet", "-m", "add app");
		rmSync(join(worktree, "app", ".git"), { recursive: true });
		git(worktree, "add", "--all");
		assert.equal(git(worktree, "status", "--porcelain"), "");
		git(source, "merge", "--quiet", "--ff-only", "ultimate/one");
		await run();
		assert.equal(state, "kept");
		assert.match(kept, /\napp: files that git takes for a submodule's/);
		assert.equal(existsSync(join(worktree, "app", "file.txt")), true);
	});

	it("goes on after git failed to forget the worktree", async () => {
		crashAt = 5; // set aside
		await run();
		crashAt = Number.POSITIVE_INFINITY;
		git(source, "update-ref", "-d", "refs/heads/ultimate/one");
		git(source, "worktree", "lock", worktree);
		await run();
		assert.equal(state, "kept");
		git(source, "worktree", "unlock", worktree);
		again();
		await run();
		removed();
	});

	it("never takes a file whose name it can't read for the one a person saw", async () => {
		mkdirSync(join(worktree, "new"));
		const file = Buffer.concat([Buffer.from(join(worktree, "new", "f")), Buffer.from([0xe9])]);
		writeFileSync(file, "one\n");
		await run();
		assert.equal(state, "kept");
		assert.equal(work, "");
	});

	it("tells a changed ignored but tracked file and changed staged content from the work a person saw", async () => {
		writeFileSync(join(worktree, ".gitignore"), "*.env\n");
		writeFileSync(join(worktree, "x.env"), "one\n");
		git(worktree, "add", "--force", "--all", ".", "x.env");
		await run();
		for (const change of [
			() => writeFileSync(join(worktree, "x.env"), "two\n"),
			() => {
				writeFileSync(join(worktree, "file.txt"), "staged\n");
				git(worktree, "add", "file.txt");
				writeFileSync(join(worktree, "file.txt"), "one\n");
			},
		]) {
			const seen = work;
			change();
			again(seen);
			await run();
			assert.equal(state, "kept");
			assert.notEqual(work, seen);
		}
	});

	it("keeps a git branch that is the target itself", async () => {
		commit(worktree, "file.txt", "two\n");
		row = { ...row, target: "ultimate/one" };
		await run();
		assert.match(kept, /is the target branch/);
		git(source, "merge", "--quiet", "--ff-only", "ultimate/one");
		row = { ...row, target: "main", aim: "ultimate/one" };
		again();
		await run();
		assert.match(kept, /is the target branch/);
		assert.equal(branches(), "main\nultimate/one");
	});

	it("puts the worktree back when someone commits after the last look", async () => {
		crashAt = 5; // set aside
		await run();
		crashAt = Number.POSITIVE_INFINITY;
		const tree = git(source, "rev-parse", "ultimate/one^{tree}");
		const late = git(source, "commit-tree", tree, "-p", "ultimate/one", "-m", "late");
		git(source, "update-ref", "refs/heads/ultimate/one", late);
		await run();
		assert.equal(state, "kept");
		assert.equal(archived, false);
		assert.equal(git(worktree, "rev-parse", "HEAD"), late);
		again();
		await run();
		assert.match(kept, /late/);
	});

	it("leaves a locked worktree, a git branch in use elsewhere and a folder that is no worktree", async () => {
		git(source, "worktree", "lock", worktree);
		await run();
		assert.match(kept, /is locked/);
		assert.equal(work, "");
		git(source, "worktree", "unlock", worktree);
		git(worktree, "checkout", "--quiet", "--detach");
		git(source, "checkout", "--quiet", "ultimate/one");
		again();
		await run();
		assert.match(kept, /is checked out in .*source/);
		// Stopped in a rebase, the branch is no worktree's in git's list.
		commit(source, "file.txt", "two\n");
		git(source, "checkout", "--quiet", "main");
		commit(source, "file.txt", "three\n");
		git(source, "merge", "--quiet", "-s", "ours", "-m", "merge", "ultimate/one");
		git(source, "checkout", "--quiet", "ultimate/one");
		assert.throws(() => git(source, "rebase", "--quiet", "main~1"));
		again();
		await run();
		assert.match(kept, /is being rebased in .*source/);
		git(source, "rebase", "--abort");
		git(source, "checkout", "--quiet", "main");
		git(source, "worktree", "remove", worktree);
		newRepository(worktree);
		again();
		await run();
		assert.match(kept, /is no worktree of/);
		assert.equal(existsSync(join(worktree, "file.txt")), true);
	});
});
