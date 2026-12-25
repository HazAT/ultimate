// What a landing leaves in the target's history, which is pushed and may be public: one merge commit in the branch's words, and
// none of them where its session is closed to somebody.
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type SessionId, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { person } from "@earendil-works/pi-roam/v1/testing";
import { appears, commit, git, World } from "./world.ts";

describe("the commit of a landing", () => {
	let w: World;
	beforeEach(async () => {
		w = new World();
		await w.open([`echo run >> '${w.base}/runs'; while [ -e '${w.base}/hold' ]; do sleep 0.05; done`]);
	});
	afterEach(() => w.close());

	const DIVERGENCE = "Two greetings:\n\n# not one";
	const submit = (session: SessionId) =>
		w.call(session, (work, ctx) => work.submit({ divergence: DIVERGENCE, call: "submit" }, ctx));
	const landed = () => w.branch("the landing", ({ state }) => state === "landed");
	const setPrivate = (session: SessionId) =>
		w.things((things) => things.setPrivate({ workspace: session, private: true }, context));
	const message = () => git(w.source, "log", "-1", "--format=%B", "main");
	const NEUTRAL = "Merge a branch into main";

	it("is a merge onto the target in the branch's words, also when the branch has all of the target", async () => {
		const before = git(w.source, "rev-parse", "main");
		const { session, worktree } = await w.started("Greet twice");
		commit(worktree, "wip.txt", "wip\n");
		const sha = commit(worktree, "file.txt", "two\n");
		await submit(session);
		const { last } = await landed();
		assert.equal(git(w.source, "log", "-1", "--format=%H %P", "main"), `${last?.landed} ${before} ${sha}`);
		assert.equal(message(), `Greet twice\n\nHow it differs from the task: ${DIVERGENCE}`);
	});

	it("says nothing of a Private branch, also one made Private during the checks", async () => {
		const { session, worktree } = await w.started("Salary plan");
		commit(worktree, "file.txt", "two\n");
		writeFileSync(join(w.base, "hold"), "");
		await submit(session);
		await appears(join(w.base, "runs"));
		await setPrivate(session);
		rmSync(join(w.base, "hold"));
		await landed();
		assert.equal(message(), NEUTRAL);
		assert.equal(git(w.source, "rev-list", "--count", "--merges", "main"), "1");
	});

	it("says nothing of a branch somebody of the project may not open", async () => {
		const vic = await person(w.server, { name: "Vic", in: [w.project], role: "viewer" }, context);
		const { session, worktree } = await w.started("Salary plan");
		await w.as(w.owner, async (ctx) => {
			const share = withTicks(await ctx.get(Workspace, { workspace: session }), "share")!;
			await share.setRole({ party: { kind: "person", person: vic.person }, role: "none" }, ctx);
		});
		commit(worktree, "file.txt", "two\n");
		await submit(session);
		const [request] = await w.asked(w.owner);
		await w.reply(w.owner, request!.request);
		await landed();
		assert.equal(message(), NEUTRAL);
	});
});
