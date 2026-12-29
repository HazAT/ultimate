// A landing that needs an owner's yes, on a real server and real git repositories, answered as people answer: through
// Pi Roam's Inbox.
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type PersonId } from "@earendil-works/pi-roam/v1";
import { person } from "@earendil-works/pi-roam/v1/testing";
import type { LandingInput } from "../request.ts";
import { before, inputOf, landed, main, open, pause, runs, setOwner, submitted, viewer, w } from "./approving.ts";
import { appears, commit, git, read } from "./world.ts";

beforeEach(open);
afterEach(() => w.close());

describe("a landing while someone who is no owner has a role", () => {
	it("runs nothing before an owner's yes, says what it is about, and lands once", async () => {
		const { sha, answer, session } = await submitted();
		assert.equal(answer.approval, true);
		const [view] = await w.asked(w.owner);
		const setups = read(w.base, "setup");
		const input = inputOf(view!);
		assert.equal(input.title, "Change it");
		assert.equal(input.startedIn, "Starter");
		assert.deepEqual([input.commit, input.target, input.count, input.added, input.removed], [sha, "main", 1, 1, 1]);
		assert.deepEqual(input.files, [{ path: "file.txt", added: 1, removed: 1 }]);
		assert.match(input.checks[0]!.command, /echo run/);
		assert.match(input.setup[0]!, /echo setup/);
		assert.match(git(w.source, ...input.diff.split(" ").slice(4)), /\+two/);
		assert.equal(view!.conversation?.session, session);
		const [item] = await w.queue();
		assert.deepEqual([item?.state, item?.step], ["waiting", "waiting for an owner's approval"]);
		await pause(500);
		assert.deepEqual([runs(), read(w.base, "setup"), main()], [0, setups, before]);
		// Whatever git is told since about what that commit is.
		const other = git(w.source, "commit-tree", `${before}^{tree}`, "-p", before, "-m", "other");
		git(w.source, "replace", sha, other);
		await w.reply(w.owner, view!.request);
		await landed();
		git(w.source, "replace", "-d", sha);
		assert.equal(read(w.source, "file.txt"), "two\n");
		assert.deepEqual([git(w.source, "rev-parse", "main^2"), runs()], [sha, 1]);
		await w.asked(w.owner, 0);
		assert.equal((await w.inputs(w.starter, /landed on main/)).length, 1);
	});

	it("is nobody's to approve but an owner's", async () => {
		const admin = await person(w.server, { name: "Ada", in: [w.project], role: "admin" }, context);
		const { session } = await submitted();
		const [view] = await w.asked(w.owner);
		assert.deepEqual(await w.inbox(admin), []);
		for (const by of [admin, viewer]) await assert.rejects(w.reply(by, view!.request));
		await assert.rejects(
			w.as({ kind: "worker", session }, async () => w.reply({ kind: "worker", session } as never, view!.request)),
		);
		await pause(300);
		assert.deepEqual([runs(), main()], [0, before]);
	});

	it("refused, tells the branch the owner's words; the branch can submit again", async () => {
		const { session, worktree } = await submitted();
		const [view] = await w.asked(w.owner);
		await w.reply(w.owner, view!.request, "Please keep the old name");
		const { last } = await w.branch("the refusal", ({ state }) => state === "failed");
		assert.match(last!.reason, /an owner, refused it: “Please keep the old name”/);
		await w.inputs(session, /Please keep the old name/);
		assert.deepEqual([runs(), main()], [0, before]);
		const sha = commit(worktree, "file.txt", "three\n");
		await w.submit(session, "again");
		const [next] = await w.asked(w.owner);
		assert.equal(inputOf(next!).commit, sha);
		await w.reply(w.owner, next!.request);
		await landed();
		assert.equal(git(w.source, "rev-parse", "main^2"), sha);
	});

	it("asks anew for a new commit, target, check or setup; the old question is gone", async () => {
		git(w.source, "branch", "next");
		const { session, worktree } = await submitted();
		let [view] = await w.asked(w.owner);
		const sha = commit(worktree, "file.txt", "three\n");
		await w.submit(session, "again");
		const renewed = async (what: string, done: (input: LandingInput) => boolean) => {
			const old = view!.request;
			for (;;) {
				const rows = await w.inbox(w.owner);
				if (rows.length === 1 && rows[0]!.request !== old && done(inputOf(rows[0]!))) {
					[view] = rows;
					break;
				}
				await pause(30);
			}
			await assert.rejects(w.reply(w.owner, old), /settled/, what);
		};
		await renewed("commit", (input) => input.commit === sha);
		await w.edit((edit, ctx) => edit.configure({ target: "next" }, ctx));
		await renewed("target", (input) => input.target === "next");
		await w.edit((edit, ctx) => edit.configure({ checks: ["true"] }, ctx));
		await renewed("checks", (input) => input.checks[0]?.command === "true");
		await w.edit((edit, ctx) => edit.configure({ setup: ["true"] }, ctx));
		await renewed("setup", (input) => input.setup[0] === "true");
		await w.reply(w.owner, view!.request);
		await landed();
		assert.deepEqual([main(), git(w.source, "rev-parse", "next^2"), runs()], [before, sha, 0]);
	});

	it("needs a new yes when the settings change, or the owner loses the flag, before the target moves", async () => {
		const other = await person(w.server, { name: "Olga" }, context);
		await setOwner(other, true);
		const { sha } = await submitted();
		const [hers] = await w.asked(other);
		await w.asked(w.owner);
		writeFileSync(join(w.base, "hold"), "");
		await w.reply(other, hers!.request);
		await appears(join(w.base, "runs"));
		await setOwner(other, false);
		rmSync(join(w.base, "hold"));
		const [mine] = await w.asked(w.owner);
		assert.equal(main(), before);
		assert.deepEqual(await w.inbox(other), []);
		// The flag back doesn't bring the old yes back.
		await setOwner(other, true);
		await w.asked(other);
		await pause(300);
		assert.equal(main(), before);
		writeFileSync(join(w.base, "hold"), "");
		rmSync(join(w.base, "runs"));
		await w.reply(w.owner, mine!.request);
		await appears(join(w.base, "runs"));
		await w.edit((edit, ctx) => edit.configure({ checks: ["true"] }, ctx));
		rmSync(join(w.base, "hold"));
		const [again] = await w.asked(w.owner);
		assert.equal(main(), before);
		assert.equal(inputOf(again!).checks[0]!.command, "true");
		await w.reply(w.owner, again!.request);
		await landed();
		assert.equal(git(w.source, "rev-parse", "main^2"), sha);
	});

	it("an owner's yes ends with their flag, also when that comes back before the target moves", async () => {
		const other = await person(w.server, { name: "Olga" }, context);
		await setOwner(other, true);
		await submitted();
		const [hers] = await w.asked(other);
		writeFileSync(join(w.base, "hold"), "");
		await w.reply(other, hers!.request);
		await appears(join(w.base, "runs"));
		await setOwner(other, false);
		await pause(500);
		await setOwner(other, true);
		rmSync(join(w.base, "hold"));
		await w.asked(w.owner);
		assert.equal(main(), before);
	});

	it("holds up nobody else", async () => {
		await submitted("First", "first.txt");
		const second = await submitted("Second", "second.txt");
		const views = await w.asked(w.owner, 2);
		const view = views.find((one) => inputOf(one).title === "Second");
		await w.reply(w.owner, view!.request);
		await landed("Second");
		assert.equal(git(w.source, "rev-parse", "main^2"), second.sha);
		assert.deepEqual(
			(await w.queue()).map(({ state }) => state),
			["waiting"],
		);
	});
});

describe("who is no owner is looked at anew", () => {
	const remove = (by: { person: PersonId }) =>
		w.things((things) =>
			things.unsetRole({ workspace: w.project, party: { kind: "person", person: by.person } }, context),
		);

	it("names them on the card, and lands without a yes once they are owners", async () => {
		const ada = await person(w.server, { name: "Ada", in: [w.project], role: "participant" }, context);
		await submitted();
		const [view] = await w.asked(w.owner);
		assert.match(view!.why ?? "", /^Vic, Ada and |^Ada and Vic |^Vic and Ada /);
		await setOwner(viewer, true);
		await remove(ada);
		await landed();
		await w.asked(w.owner, 0);
		assert.equal(runs(), 1);
	});

	it("lands without asking once the one there at its start is an owner, or gone", async () => {
		const started = await w.started("Change it", "Change it");
		commit(started.worktree, "file.txt", "two\n");
		await setOwner(viewer, true);
		assert.equal((await w.submit(started.session, "submit")).approval, false);
		await landed();
		await setOwner(viewer, false);
		const next = await w.started("Next", "Next");
		commit(next.worktree, "next.txt", "next\n");
		await remove(viewer);
		assert.equal((await w.submit(next.session, "submit")).approval, false);
		await landed("Next");
	});

	it("keeps an owner's no given before the last one who is no owner left", async () => {
		const { session } = await submitted();
		const [view] = await w.asked(w.owner);
		await w.reply(w.owner, view!.request, "Not this one");
		await remove(viewer);
		await w.branch("the refusal", ({ state }) => state === "failed");
		await w.inputs(session, /Not this one/);
		assert.deepEqual([runs(), main()], [0, before]);
	});

	it("still asks for someone who came after its start", async () => {
		await remove(viewer);
		const started = await w.started("Change it", "Change it");
		commit(started.worktree, "file.txt", "two\n");
		await person(w.server, { name: "Ada", in: [w.project], role: "viewer" }, context);
		assert.equal((await w.submit(started.session, "submit")).approval, true);
		const [view] = await w.asked(w.owner);
		assert.match(view!.why ?? "", /^Ada has a role/);
	});
});
