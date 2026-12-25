// What the lander logs of a landing, and that a landing never depends on it.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { type Ctx, BACKGROUND_CONTEXT as context, type PiRoamPrincipal, withTicks } from "@earendil-works/pi-roam/v1";
import { type Logged, RepositoryKind, type SubmissionId } from "../contract.ts";
import { newLog } from "../log.ts";
import { appears, commit, git, World } from "./world.ts";

describe("the lander's log", () => {
	let w: World;
	const log = () =>
		w.as(w.owner, async (ctx) => {
			const held = await ctx.get(RepositoryKind.contract, { workspace: w.project, thing: w.repository });
			const watch = await withTicks(held, "read")!.log.watch(ctx);
			await watch.stop();
			return watch.value.rows;
		});
	const record = (submission: SubmissionId) =>
		w.as(w.owner, async (ctx) => {
			const held = await ctx.get(RepositoryKind.contract, { workspace: w.project, thing: w.repository });
			return withTicks(held, "edit")!.record({ submission }, ctx);
		});
	const shown = ({ steps }: Pick<Logged, "steps">) => steps.map(({ kind, state }) => `${kind} ${state}`);

	beforeEach(() => {
		w = new World();
	});
	afterEach(() => w.close());

	it("has each step, what it printed and what landed; refused, where it ended", async () => {
		await w.open(["echo first $PWD", "test ! -e bad.txt || { echo no bad files; exit 3; }"], {
			setup: ["echo set up"],
		});
		const { session, worktree } = await w.started();
		commit(worktree, "bad.txt", "bad\n");
		const refused = await w.submit(session);
		await w.branch("the refusal", ({ state }) => state === "failed");
		git(worktree, "rm", "--quiet", "bad.txt");
		commit(worktree, "good.txt", "good\n");
		const landed = await w.submit(session, "submit-2");
		await w.branch("the landing", ({ state }) => state === "landed");
		const rows = await log();
		assert.deepEqual(
			rows.map(({ submission, outcome, tries }) => [submission, outcome, tries]),
			[
				[landed.submission, "landed", 1],
				[refused.submission, "failed", 1],
			],
		);
		assert.deepEqual(shown(rows[1]!), [
			"prepare passed",
			"setup passed",
			"merge passed",
			"check passed",
			"check failed",
			"move waiting",
		]);
		assert.deepEqual(shown(rows[0]!), [
			"prepare passed",
			"merge passed",
			"check passed",
			"check passed",
			"move passed",
		]);
		const one = await record(refused.submission);
		assert.deepEqual(one.outputs, [
			{ step: 1, text: "set up" },
			{ step: 3, text: "first <repository>/landing" },
			{ step: 4, text: "no bad files" },
		]);
		const two = await record(landed.submission);
		assert.deepEqual([two.count, two.files, two.commits[0]?.subject], [2, 1, "change good.txt"]);
	});

	it("begins again after a restart in the middle of a check, and says so", async () => {
		const [mark, go] = [join(w.base, "runs"), join(w.base, "go")];
		await w.open([`touch ${mark}; until test -e ${go}; do sleep 0.05; done`]);
		const { session, worktree } = await w.started();
		commit(worktree, "good.txt", "good\n");
		await w.submit(session);
		await appears(mark);
		const [item] = await w.queue();
		assert.deepEqual(shown(item!), ["prepare passed", "merge passed", "check running", "move waiting"]);
		w.server = await w.server.restart(context);
		writeFileSync(go, "");
		await w.branch("the landing", ({ state }) => state === "landed");
		const [row] = await log();
		assert.deepEqual([row?.outcome, row?.tries], ["landed", 2]);
	});

	it("a write that fails is reported and holds up nothing", async () => {
		const said = mock.method(console, "error", () => {});
		const broken = newLog({} as never, () => Promise.reject(new Error("the disk is full")));
		const ctx = context as Ctx<PiRoamPrincipal>;
		await broken.begin("s" as SubmissionId, [], ctx);
		await broken.at("s" as SubmissionId, { kind: "merge", command: "" }, ctx);
		await broken.said("s" as SubmissionId, "words", ctx);
		assert.equal(said.mock.callCount() > 0, true);
		said.mock.restore();
	});
});
