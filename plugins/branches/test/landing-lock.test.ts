// The lock both landers of a repository take to move its target, held here by another process that knows only the file and
// the kind of lock, as another program's lander does.
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, afterEach, beforeEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { person } from "@earendil-works/pi-roam/v1/testing";
import { whileMoving } from "../landing-lock.ts";
import { appears, commit, git, read, World } from "./world.ts";

const pause = (ms: number) => new Promise((next) => setTimeout(next, ms));
const holders: ChildProcess[] = [];
after(() => {
	for (const holder of holders) holder.kill("SIGKILL");
});

/** Another process holding the lock in git folder `common` until it is killed. */
async function holding(common: string): Promise<ChildProcess> {
	const script = `
		const { DatabaseSync } = require("node:sqlite");
		const database = new DatabaseSync(process.argv[1]);
		database.exec("BEGIN EXCLUSIVE");
		process.stdout.write("held");
		setInterval(() => {}, 1000);`;
	const holder = spawn(process.execPath, ["-e", script, join(common, "ultimate-landing.lock.db")], {
		stdio: ["ignore", "pipe", "ignore"],
	});
	holders.push(holder);
	await once(holder.stdout!, "data");
	return holder;
}
async function killed(holder: ChildProcess): Promise<void> {
	const gone = once(holder, "exit");
	holder.kill("SIGKILL");
	await gone;
}
/** Whether another program could take the lock now. */
function free(common: string): boolean {
	const database = new DatabaseSync(join(common, "ultimate-landing.lock.db"), { timeout: 0 });
	try {
		database.exec("BEGIN EXCLUSIVE; ROLLBACK");
		return true;
	} catch {
		return false;
	} finally {
		database.close();
	}
}

describe("the lock", () => {
	let common: string;
	beforeEach(() => {
		common = mkdtempSync(join(tmpdir(), "ultimate-landing-lock-"));
	});
	afterEach(() => rmSync(common, { recursive: true, force: true }));
	const never = new AbortController().signal;

	it("goes to the next one when its holder is killed, and stays a file", async () => {
		const holder = await holding(common);
		let ran = false;
		const moving = whileMoving(common, never, async () => {
			ran = true;
			assert.equal(free(common), false);
		});
		await pause(300);
		assert.equal(ran, false);
		await killed(holder);
		await moving;
		assert.equal(ran, true);
		assert.equal(free(common), true);
		assert.deepEqual(readdirSync(common), ["ultimate-landing.lock.db"]);
	});

	it("is free again when the move throws", async () => {
		await assert.rejects(
			whileMoving(common, never, () => Promise.reject(new Error("no"))),
			/^Error: no$/,
		);
		assert.equal(free(common), true);
	});

	it("held for good fails by name; a stop ends the wait", async () => {
		await holding(common);
		const move = () => assert.fail("it moved");
		await assert.rejects(
			whileMoving(common, never, move, 300),
			/held the landing lock for .*ultimate-landing\.lock\.db/,
		);
		const stop = new AbortController();
		const waiting = whileMoving(common, stop.signal, move);
		stop.abort(new Error("stopped"));
		await assert.rejects(waiting, /^Error: stopped$/);
	});
});

describe("a landing", () => {
	let w: World;
	let common: string;
	let before: string;
	const main = () => git(w.source, "rev-parse", "main");
	beforeEach(async () => {
		w = new World();
		await w.open([`echo run >> '${w.base}/runs'; while [ -e '${w.base}/hold' ]; do sleep 0.05; done`]);
		common = join(w.source, ".git");
		before = main();
	});
	afterEach(() => w.close());
	/** A branch submitted, its check held until `hold` goes. */
	const submitted = async () => {
		writeFileSync(join(w.base, "hold"), "");
		const { session, worktree } = await w.started();
		const sha = commit(worktree, "ours.txt", "ours\n");
		await w.submit(session);
		return sha;
	};
	const moving = async () => {
		while ((await w.queue())[0]?.step !== "moving main") await pause(20);
	};

	it("waits while another lander moves the target, then lands on top", async () => {
		const sha = await submitted();
		await appears(join(w.base, "runs"));
		const holder = await holding(common);
		rmSync(join(w.base, "hold"));
		await moving();
		await pause(500);
		assert.equal(main(), before);
		const theirs = commit(w.source, "theirs.txt", "theirs\n");
		await killed(holder);
		const { last } = await w.branch("the landing", ({ state }) => state === "landed");
		assert.equal(main(), last?.landed);
		for (const landed of [sha, theirs]) git(w.source, "merge-base", "--is-ancestor", landed, "main");
		assert.equal(git(w.source, "status", "--porcelain"), "");
		assert.equal(read(w.base, "runs"), "run\nrun\n");
	});

	it("keeps others out until git has moved the target", async () => {
		// Git stops in the checkout after our comparison, halfway through its files.
		const slow = `[ "$PWD" != '${w.source}' ] || { touch '${w.base}/writing'; while [ -e '${w.base}/stay' ]; do sleep 0.05; done; }; cat`;
		git(w.source, "config", "filter.slow.smudge", slow);
		writeFileSync(join(common, "info", "attributes"), "ours.txt filter=slow\n");
		writeFileSync(join(w.base, "stay"), "");
		const sha = await submitted();
		await appears(join(w.base, "runs"));
		await pause(300);
		// Not during the checks.
		assert.equal(!existsSync(join(common, "ultimate-landing.lock.db")) || free(common), true);
		rmSync(join(w.base, "hold"));
		await appears(join(w.base, "writing"));
		assert.deepEqual([free(common), main()], [false, before]);
		rmSync(join(w.base, "stay"));
		await w.branch("the landing", ({ state }) => state === "landed");
		assert.deepEqual([free(common), git(w.source, "rev-parse", "main^2")], [true, sha]);
		assert.equal(git(w.source, "status", "--porcelain"), "");
	});

	it("doesn't move the target on a yes that ended while it waited for the lock", async () => {
		await person(w.server, { name: "Vic", in: [w.project], role: "viewer" }, context);
		const olga = await person(w.server, { name: "Olga" }, context);
		const setOwner = (owner: boolean) =>
			w.things((things) => things.setOwner({ person: olga.person, owner }, context));
		await setOwner(true);
		await submitted();
		const [hers] = await w.asked(olga);
		await w.reply(olga, hers!.request);
		await appears(join(w.base, "runs"));
		const holder = await holding(common);
		rmSync(join(w.base, "hold"));
		await moving();
		await setOwner(false);
		await killed(holder);
		await w.asked(w.owner);
		assert.deepEqual([free(common), main()], [true, before]);
	});
});
