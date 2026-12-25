// A landing that waits for an owner's yes and is cut off, taken back or left unanswered, and one where who has a role changes.
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, SessionRequestWrites } from "@earendil-works/pi-roam/v1";
import { person } from "@earendil-works/pi-roam/v1/testing";
import { type Landed, landAll } from "../landing.ts";
import { LandingApproval } from "../request.ts";
import { before, inputOf, landed, main, open, pause, runs, submitted, viewer, w } from "./approving.ts";
import { appears, commit, git } from "./world.ts";

beforeEach(open);
afterEach(() => w.close());

describe("a landing that waits for an owner", () => {
	it("takes back a request a crash kept from being stored", async () => {
		const { session, worktree } = await submitted();
		const [view] = await w.asked(w.owner);
		// As the plugin raises them: made, and then the server stopped.
		await w.as({ kind: "worker", session }, async (ctx) =>
			(await ctx.get(SessionRequestWrites, { session })).raise(
				{
					type: LandingApproval.name,
					input: { ...inputOf(view!), commit: "lost" },
					why: "",
					to: [w.owner.person],
					origin: { conversation: "1", toolCall: "lost" },
					invocation: "1000000000000001",
				},
				ctx,
			),
		);
		await w.asked(w.owner, 2);
		w.server = await w.server.restart(context);
		assert.equal((await w.asked(w.owner))[0]!.request, view!.request);
		const sha = commit(worktree, "file.txt", "three\n");
		await w.submit(session, "again");
		while (inputOf((await w.asked(w.owner))[0]!).commit !== sha) await pause(30);
	});

	it("takes any call id, and doesn't push after a crash what nobody agreed to", async () => {
		const { session, worktree } = await w.started();
		const sha = commit(worktree, "file.txt", "two\n");
		const at = { conversation: "1", toolCall: "c".repeat(460) };
		const answer = await w.call(session, (work, ctx) => work.submit({ divergence: "None", call: "long", at }, ctx));
		assert.equal(answer.approval, true);
		await w.asked(w.owner);
		const settled: Landed[] = [];
		git(w.source, "merge", "--quiet", "--ff-only", sha);
		const landing = {
			submission: answer.submission,
			commit: sha,
			target: "main",
			merged: sha,
			title: "",
			divergence: "",
			session,
			project: w.project,
			folder: w.source,
			common: join(w.source, ".git"),
			root: w.base,
			checks: [],
			setup: [],
			push: "elsewhere",
		};
		await w.asServer((ctx) =>
			landAll(
				{
					next: async () => (settled.length === 0 ? landing : undefined),
					step: async () => true,
					moved: async () => assert.fail("it pushes"),
					standing: async () => ({
						approval: { digest: "then", requests: [], by: w.owner.person },
						digest: "now",
					}),
					closed: async () => false,
					hold: async () => {},
					settle: async (_submission, landed) => void settled.push(landed),
					log: { begin: async () => {}, at: async () => {}, said: async () => {} },
				},
				ctx,
			),
		);
		assert.deepEqual(settled[0]?.kind === "landed" && settled[0].push.state, "failed");
	});

	it("withdrawn, or its branch concluded, ends; the session archived too", async () => {
		const { session } = await submitted();
		const [view] = await w.asked(w.owner);
		await w.as({ kind: "worker", session }, async (ctx) =>
			(await ctx.get(SessionRequestWrites, { session })).withdraw({ request: view!.request }, ctx),
		);
		const { last } = await w.branch("the end", ({ state }) => state === "failed");
		assert.match(last!.reason, /was withdrawn/);
		const two = await submitted("Second", "second.txt");
		await w.asked(w.owner);
		await w.call(two.session, (work, ctx) => work.conclude({ note: "No" }, ctx));
		await w.asked(w.owner, 0);
		const three = await submitted("Third", "third.txt");
		await w.asked(w.owner);
		await w.archive(three.session, true);
		await w.asked(w.owner, 0);
		const ended = await w.branch("the archive", ({ state }) => state === "failed", "Third");
		assert.match(ended.last!.reason, /was archived/);
		assert.deepEqual([runs(), main()], [0, before]);
	});

	it("unanswered until it expires, tells the branch and runs nothing", async () => {
		const { session } = await submitted();
		await w.asked(w.owner);
		// A week passes while the server is down.
		await w.server.stop(context);
		const store = new DatabaseSync(join(w.server.dataDir, "server", "store.sqlite"));
		const [table] = store
			.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE '%things%requests'")
			.all();
		const { changes } = store.prepare(`UPDATE "${table!.name}" SET "expiresAt" = 1 WHERE "closedAt" = 0`).run();
		store.close();
		assert.equal(changes, 1);
		w.server = await w.server.restart(context);
		const { last } = await w.branch("the end", ({ state }) => state === "failed");
		assert.match(last!.reason, /no owner answered in time/);
		await w.inputs(session, /no owner answered in time/);
		assert.deepEqual([runs(), main()], [0, before]);
	});

	it("goes on after a restart: one question, and a yes during the checks lands once", async () => {
		const { sha } = await submitted();
		const [view] = await w.asked(w.owner);
		w.server = await w.server.restart(context);
		await pause(1_000);
		const [same] = await w.asked(w.owner);
		assert.equal(same!.request, view!.request);
		writeFileSync(join(w.base, "hold"), "");
		await w.reply(w.owner, view!.request);
		await appears(join(w.base, "runs"));
		w.server = await w.server.restart(context);
		rmSync(join(w.base, "hold"));
		await landed();
		assert.equal(git(w.source, "rev-parse", "main^2"), sha);
		assert.equal((await w.inputs(w.starter, /landed on main/)).length, 1);
		assert.deepEqual(await w.inbox(w.owner), []);
	});
});

describe("someone who is no owner", () => {
	it("given a role during the checks stops an automatic landing until an owner agrees", async () => {
		const party = { kind: "person", person: viewer.person } as const;
		await w.things((things) => things.unsetRole({ workspace: w.project, party }, context));
		writeFileSync(join(w.base, "hold"), "");
		const { sha, answer } = await submitted();
		assert.equal(answer.approval, false);
		await appears(join(w.base, "runs"));
		await person(w.server, { name: "Ann", in: [w.project], role: "viewer" }, context);
		rmSync(join(w.base, "hold"));
		const [view] = await w.asked(w.owner);
		assert.equal(main(), before);
		await w.reply(w.owner, view!.request);
		await landed();
		assert.equal(git(w.source, "rev-parse", "main^2"), sha);
	});

	it("gone before the submission, the branch they could have steered still needs a yes; a later one doesn't", async () => {
		const { session, worktree } = await w.started();
		const party = { kind: "person", person: viewer.person } as const;
		await w.things((things) => things.unsetRole({ workspace: w.project, party }, context));
		const sha = commit(worktree, "file.txt", "two\n");
		assert.equal((await w.submit(session)).approval, true);
		const [view] = await w.asked(w.owner);
		assert.deepEqual([runs(), main()], [0, before]);
		await w.reply(w.owner, view!.request);
		await landed();
		assert.equal(git(w.source, "rev-parse", "main^2"), sha);
		const later = await submitted("Later", "later.txt");
		assert.equal(later.answer.approval, false);
		await landed("Later");
	});
});
