// The lander under random orders of what branches and others do (commit, submit, conclude, move the target, restart the
// server, let the checks end): a model of what has to come of it, held against a real server and real git repositories after
// each step. The check holds until the model lets it end, so each step's outcome is exact. Seeded, so a run repeats; a
// failure shrinks to the fewest steps that still fail, and names them. The cases share one server, each on a project and
// repository of its own: its start was a quarter of a case. Longer, or with another seed, in `plugins/`:
//   LANDINGS_RUNS=50 LANDINGS_SEED=7 TEST_MINUTES=60 PLUGINS=branches npm test
import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type SessionId } from "@earendil-works/pi-roam/v1";
import * as fc from "fast-check";
import type { Branch } from "../contract.ts";
import { commit, git, read, World } from "./world.ts";

const RUNS = Number(process.env.LANDINGS_RUNS ?? 4);
const SEED = Number(process.env.LANDINGS_SEED ?? 20270101);
/**
 * How long the runs may take, in ms: a case takes about 10 seconds, 11 on a busy machine, as most of it is waiting for the
 * lander's look whether the target moved. A failure's shrinking stops there too, and names the shortest steps it found by then.
 */
const LIMIT = RUNS * 30_000;

const SLOTS = ["A", "B", "C"] as const;
type Slot = (typeof SLOTS)[number];
/** Divergences as agents write them, one with Markdown the history has to keep as it is. */
const DIVERGENCES = ["None", "Two greetings:\n\n# not one"];

type Mine = {
	session: SessionId;
	worktree: string;
	/** `queued`: submitted, not settled yet. */
	state: "working" | "queued" | "landed" | "failed" | "closed";
	/** Its newest commit; `undefined` before its first. */
	head?: string;
	/** What its last submission was, and how it ended. */
	submitted?: { commit: string; divergence: string; bad: boolean; touched: boolean };
	ended?: "landed" | "check" | "conflict";
	submits: number;
	/** Whether its tree has `bad.txt`, which the check refuses. */
	bad: boolean;
	/** Whether it changed `file.txt`, and which version of it on the target it started from. */
	touched: boolean;
	base: number;
	commits: number;
};
/** The target's history after the run's start, first parents only. */
type Entry = { kind: "owner"; commit: string } | { kind: "landing"; slot: Slot; commit: string; divergence: string };
type Model = {
	branches: Partial<Record<Slot, Mine>>;
	/** Submissions in the order they were made: the lander's. */
	queue: Slot[];
	history: Entry[];
	/** Which version of `file.txt` the target has: each change of it there is one more. */
	file: number;
	owners: number;
};
/** `dir` holds what the case's check writes: how often it ran, and `hold`. */
type Real = { w: World; start: string; dir: string };

/** The check: counts its runs, holds while `hold` is there, and refuses `bad.txt`. */
const checkOf = (base: string) =>
	`echo run >> '${base}/runs'; while [ -e '${base}/hold' ]; do sleep 0.05; done; [ ! -e bad.txt ] || { echo "bad.txt is there"; exit 1; }`;

const titleOf = (slot: Slot) => `Branch ${slot}`;
const pause = (ms: number) => new Promise((next) => setTimeout(next, ms));
const runs = (dir: string) => (existsSync(join(dir, "runs")) ? read(dir, "runs").split("\n").length - 1 : 0);
/** Waits until the check ran more often than `before`: a landing is at its check. */
async function checking(dir: string, before: number): Promise<void> {
	for (const end = Date.now() + 15_000; runs(dir) <= before; await pause(20))
		if (Date.now() > end) throw new Error(`no check ran after ${before} runs`);
}

/** Whether `mine`'s submission conflicts with the target as it is in `m`: both changed `file.txt` since it started. */
const conflicts = (m: Readonly<Model>, mine: Mine) => mine.submitted!.touched && mine.base !== m.file;

/**
 * The lander goes on with the queue, the check runs now ended at `before`: those first in it that conflict with the target
 * fail at once, without a check; the next one is at its check.
 */
async function onward(m: Model, { w, dir }: Real, before: number): Promise<void> {
	const failing: Slot[] = [];
	for (let first = m.queue[0]; first !== undefined && conflicts(m, m.branches[first]!); first = m.queue[0]) {
		Object.assign(m.branches[first]!, { state: "failed", ended: "conflict" });
		failing.push(m.queue.shift()!);
	}
	const failed = async () => (await w.branches()).filter((row) => row.state === "failed").map(({ title }) => title);
	for (const slot of failing)
		for (const end = Date.now() + 30_000; !(await failed()).includes(titleOf(slot)); await pause(30))
			if (Date.now() > end) throw new Error(`${titleOf(slot)} didn't fail within 30 seconds`);
	if (m.queue.length > 0) await checking(dir, before);
}

/** Whether another program could take the landers' lock now. */
function free(w: World): boolean {
	const database = new DatabaseSync(join(w.source, ".git", "ultimate-landing.lock.db"), { timeout: 0 });
	try {
		database.exec("BEGIN EXCLUSIVE; ROLLBACK");
		return true;
	} catch {
		return false;
	} finally {
		database.close();
	}
}

/** What the target's history, the branches and the lander have to say now; `settled` once nothing is queued. */
async function holds(m: Model, { w, start }: Real, settled: boolean): Promise<void> {
	// One git for the whole history: each step reads it, and under load each process takes long to start.
	const log = git(w.source, "log", "--first-parent", "--reverse", "--format=%H%x00%P%x00%B%x01", `${start}..main`);
	const commits = log
		.split("\x01")
		.slice(0, -1)
		.map((one) => one.trim().split("\0"));
	const lines = commits.map(([sha]) => sha!);
	assert.equal(
		lines.length,
		m.history.length,
		`the target's history: ${lines.length} commits, not ${m.history.length}`,
	);
	let before = start;
	for (const [index, entry] of m.history.entries()) {
		const [sha, parents, body] = commits[index]!;
		if (entry.kind === "owner") assert.equal(sha, entry.commit);
		else {
			assert.equal(parents, `${before} ${entry.commit}`);
			const message = `${titleOf(entry.slot)}\n\nHow it differs from the task: ${entry.divergence}`;
			assert.equal(body!.trim(), message);
		}
		before = sha!;
	}
	assert.equal(
		git(w.source, "ls-tree", "--name-only", "main", "bad.txt"),
		"",
		"the target has what the check refuses",
	);
	if (!settled) return;
	assert.deepEqual(await w.queue(), []);
	assert.equal(free(w), true, "the lock is held with nothing to land");
	assert.equal(git(w.source, "status", "--porcelain"), "");
	const rows = await w.branches();
	for (const slot of SLOTS) {
		const mine = m.branches[slot];
		if (mine === undefined) continue;
		const row = rows.find(({ title }) => title === titleOf(slot))!;
		assert.equal(row.state, mine.state, `${titleOf(slot)}'s state`);
		if (mine.ended === "landed") {
			const at = m.history.findIndex((entry) => entry.kind === "landing" && entry.slot === slot);
			assert.equal(row.last?.landed, lines[at]);
		}
		if (mine.state === "failed")
			assert.match(
				row.last!.reason,
				mine.ended === "check" ? /^the check failed/ : /conflicts with main in file\.txt/,
			);
	}
}

/** Nothing is queued, the check holds again, and all that is settled is as the model says. */
async function settled(m: Model, r: Real): Promise<void> {
	const rows = () => r.w.branches();
	const open = (list: readonly Branch[]) => list.some(({ state }) => state === "submitted" || state === "landing");
	for (const end = Date.now() + 60_000; open(await rows()) || (await r.w.queue()).length > 0; await pause(30))
		if (Date.now() > end) throw new Error("the lander didn't settle within a minute");
	writeFileSync(join(r.dir, "hold"), "");
	await holds(m, r, true);
}

type Command = fc.AsyncCommand<Model, Real>;
const command = (
	name: string,
	check: (m: Readonly<Model>) => boolean,
	run: (m: Model, r: Real) => Promise<void>,
): Command => ({
	check,
	run: async (m, r) => {
		await run(m, r);
		await holds(m, r, m.queue.length === 0);
	},
	toString: () => name,
});

const start = (slot: Slot) =>
	command(
		`start ${slot}`,
		(m) => m.branches[slot] === undefined,
		async (m, { w }) => {
			const { session, worktree } = await w.started(titleOf(slot), `start-${slot}`);
			const mine: Mine = {
				session,
				worktree,
				state: "working",
				bad: false,
				touched: false,
				base: m.file,
				commits: 0,
				submits: 0,
			};
			m.branches[slot] = mine;
		},
	);

/** A branch commits: a file of its own, `bad.txt`, its removal, or a change of `file.txt`, which the target has too. */
const change = (slot: Slot, kind: Kind) =>
	command(
		`${slot} commits ${kind}`,
		(m) => {
			const mine = m.branches[slot];
			const at = mine?.state === "working" || mine?.state === "queued" || mine?.state === "failed";
			return at && (kind === "bad" ? !mine!.bad : kind === "fix" ? mine!.bad : true);
		},
		async (m) => {
			const mine = m.branches[slot]!;
			mine.commits++;
			if (kind === "fix") {
				git(mine.worktree, "rm", "--quiet", "bad.txt");
				git(mine.worktree, "commit", "--quiet", "-m", "fix");
				mine.head = git(mine.worktree, "rev-parse", "HEAD");
			} else {
				const file = { own: `${slot}-${mine.commits}.txt`, bad: "bad.txt", file: "file.txt" }[kind];
				mine.head = commit(mine.worktree, file, `${slot} ${mine.commits}\n`);
			}
			if (kind === "bad" || kind === "fix") mine.bad = kind === "bad";
			if (kind === "file") mine.touched = true;
		},
	);

const submit = (slot: Slot, divergence: string) =>
	command(
		`${slot} submits`,
		(m) => ["working", "queued", "failed"].includes(m.branches[slot]?.state ?? ""),
		async (m, r) => {
			const { w } = r;
			const mine = m.branches[slot]!;
			const call = `submit-${++mine.submits}`;
			const ran = w.call(mine.session, (work, ctx) => work.submit({ divergence, call }, ctx));
			if (mine.state === "queued") return void (await assert.rejects(ran, /still landing/));
			if (mine.head === undefined) return void (await assert.rejects(ran, /nothing to land/));
			const runsBefore = runs(r.dir);
			assert.equal((await ran).commit, mine.head);
			mine.state = "queued";
			mine.submitted = { commit: mine.head, divergence, bad: mine.bad, touched: mine.touched };
			m.queue.push(slot);
			// The first in the queue is at its check before anything else happens, or failed: it conflicts.
			if (m.queue.length === 1) await onward(m, r, runsBefore);
		},
	);

const conclude = (slot: Slot) =>
	command(
		`${slot} concludes`,
		(m) => m.branches[slot] !== undefined,
		async (m, { w }) => {
			const mine = m.branches[slot]!;
			const ran = w.call(mine.session, (work, ctx) => work.conclude({ note: "Not wanted." }, ctx));
			if (mine.state === "queued") return void (await assert.rejects(ran));
			const { state } = await ran;
			if (mine.state !== "landed") mine.state = "closed";
			assert.equal(state, mine.state);
		},
	);

/** Another program, or a person, moves the target: a file of its own, or `file.txt`. A check under way starts anew. */
const move = (file: boolean) =>
	command(
		`the target moves${file ? " in file.txt" : ""}`,
		() => true,
		async (m, r) => {
			const { w } = r;
			const before = runs(r.dir);
			m.owners++;
			const sha = commit(w.source, file ? "file.txt" : `owner-${m.owners}.txt`, `owner ${m.owners}\n`);
			m.history.push({ kind: "owner", commit: sha });
			if (file) m.file++;
			await onward(m, r, before);
		},
	);

/** The check lets go: every submission is settled, in the order it came. */
const settle = command(
	"the checks end",
	(m) => m.queue.length > 0,
	async (m, r) => {
		for (const slot of m.queue) {
			const mine = m.branches[slot]!;
			const { commit, divergence, bad, touched } = mine.submitted!;
			mine.ended = conflicts(m, mine) ? "conflict" : bad ? "check" : "landed";
			mine.state = mine.ended === "landed" ? "landed" : "failed";
			if (mine.ended !== "landed") continue;
			m.history.push({ kind: "landing", slot, commit, divergence });
			if (touched) m.file++;
		}
		m.queue = [];
		rmSync(join(r.dir, "hold"));
		await settled(m, r);
	},
);

/** The server restarts, a check maybe under way: it runs again, and its landing happens once. */
const restart = command(
	"the server restarts",
	() => true,
	async (m, r) => {
		const { w } = r;
		const before = runs(r.dir);
		w.server = await w.server.restart(context);
		await onward(m, r, before);
	},
);

/** A branch commits and submits at once, as it mostly does. */
const work = (slot: Slot, kind: Kind, divergence: string): Command => {
	const commits = change(slot, kind);
	const submits = submit(slot, divergence);
	return {
		check: (m) => commits.check(m),
		run: async (m, r) => {
			await commits.run(m, r);
			await submits.run(m, r);
		},
		toString: () => `${slot} commits ${kind} and submits`,
	};
};

type Kind = "own" | "bad" | "fix" | "file";
const slot = fc.constantFrom(...SLOTS);
const kind = fc.constantFrom<Kind[]>("own", "own", "bad", "fix", "file");
const divergence = fc.constantFrom(...DIVERGENCES);
/** Each kind of step, as often as it is worth: most of them are branches' work and the checks' end. */
const steps = fc.commands(
	[
		fc.oneof(
			{ weight: 6, arbitrary: fc.tuple(slot, kind, divergence).map((args) => work(...args)) },
			{ weight: 2, arbitrary: fc.tuple(slot, kind).map((args) => change(...args)) },
			{ weight: 2, arbitrary: fc.tuple(slot, divergence).map((args) => submit(...args)) },
			{ weight: 3, arbitrary: fc.constant(settle) },
			{ weight: 3, arbitrary: fc.boolean().map(move) },
			{ weight: 1, arbitrary: slot.map(start) },
			{ weight: 1, arbitrary: slot.map(conclude) },
			{ weight: 1, arbitrary: fc.constant(restart) },
		),
	],
	{ size: "max", maxCommands: 30 },
);

describe("the lander", () => {
	// A case takes about 10 seconds: mostly the lander's looks whether the target moved, the restarts and the branches' starts.
	it(
		"keeps the target's history, the lock and the branches as the model says, whatever the order",
		{ timeout: LIMIT + 60_000 },
		async () => {
			const w = new World();
			try {
				let cases = 0;
				await fc.assert(
					fc.asyncProperty(steps, async (commands) => {
						// Each case, a shrinking one too, on a project and a check of its own: one that failed may have left a landing held.
						const dir = join(w.base, `case-${++cases}`);
						mkdirSync(dir);
						writeFileSync(join(dir, "hold"), "");
						await (cases === 1 ? w.open([checkOf(dir)]) : w.anew([checkOf(dir)]));
						const m: Model = { branches: {}, queue: [], history: [], file: 0, owners: 0 };
						const r: Real = { w, start: git(w.source, "rev-parse", "main"), dir };
						// Two branches are there from the start, so that most steps have one to act on; the third starts in between.
						for (const at of ["A", "B"] as const) await start(at).run(m, r);
						await fc.asyncModelRun(() => ({ model: m, real: r }), commands);
						if (m.queue.length > 0) await settle.run(m, r);
						await told(m, w);
					}),
					{
						numRuns: RUNS,
						seed: SEED,
						plugins: [fc.interruptAfterTimeLimit(LIMIT, { failOnInterrupt: true })],
					},
				);
			} finally {
				await w.close();
			}
		},
	);
});

/** Each landing told its starter once; each refused submission told its branch why. */
async function told(m: Model, w: World): Promise<void> {
	for (const entry of m.history) {
		if (entry.kind !== "landing") continue;
		const news = new RegExp(`Branch ${entry.slot}.{1,4}\\(session [^)]*\\) landed on main`);
		const times = (await w.inputs(w.starter, news)).filter((input) => news.test(input)).length;
		assert.equal(times, 1, `${titleOf(entry.slot)}'s starter was told of its landing ${times} times`);
	}
	for (const slot of SLOTS) {
		const mine = m.branches[slot];
		if (mine?.state !== "failed") continue;
		await w.inputs(mine.session, mine.ended === "check" ? /bad\.txt is there/ : /conflicts with main in file\.txt/);
	}
}
