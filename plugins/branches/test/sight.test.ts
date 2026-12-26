// Who gets which branch, read from what arrives on each person's own connection.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { delimiter, join as pathOf } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	ArchivedList,
	BACKGROUND_CONTEXT as context,
	type SessionId,
	until,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, type PagePerson, person } from "@earendil-works/pi-roam/v1/testing";
import { tokensOf } from "../../shared/prompt.ts";
import { RepositoryKind, type SubmissionId } from "../contract.ts";
import { LandedLines } from "../lines.ts";
import { readersOf } from "../readers.ts";
import { SessionsNow } from "../sidebar.ts";
import { followOpen } from "../sight.ts";
import { StartPrompt } from "../start-prompt.ts";
import { commit, git, type Wire, World } from "./world.ts";

const CHECK = "test ! -e secret-check-command";
const TITLES = ["Hidden plan", "Open plan"];

describe("the sessions a reader may open", () => {
	const ids = ["live", "new", "old"] as SessionId[];
	/** What is told of a live session and an archive of two pages, whose second one `more` brings by calling what it gets. */
	const followed = async (more: (bring: () => void) => Promise<unknown>) => {
		const end = new AbortController();
		const page = (sessions: SessionId[], moreAfter = false) => ({
			rows: sessions.map((workspace) => ({ workspace })),
			moreAfter,
		});
		type Hear = (call: { kind: "value"; value: ReturnType<typeof page> }) => void;
		const listOf = (value: ReturnType<typeof page>, heard: (hear: Hear) => void = () => {}) => ({
			watch: async () => ({ value, start: heard, closed: new Promise(() => {}), stop: async () => {} }),
		});
		const get = async (contract: { name: string }) => {
			if (contract.name !== ArchivedList.name) return { list: listOf(page(ids.slice(0, 1))) };
			let hear: Hear = () => {};
			const list = listOf(page(ids.slice(1, 2), true), (heard) => {
				hear = heard;
			});
			return { list, more: () => more(() => hear({ kind: "value", value: page(ids.slice(1)) })) };
		};
		const host = { root: (run: (ctx: unknown) => Promise<unknown>) => run({ get }) };
		const told: SessionId[][] = [];
		const observer = { advance: ({ value }: { value: SessionId[] }) => told.push(value) };
		const { value } = await followOpen(
			{ kind: "agent", session: ids[0]! },
			host as never,
			observer as never,
			withAbortSignal(end.signal, context),
		);
		return { value, told, end: () => end.abort() };
	};

	it("are answered once every page of the archive is there, however long that takes", async () => {
		const { value, told, end } = await followed(async (bring) => {
			setTimeout(bring, 200);
		});
		end();
		assert.deepEqual([value, told], [ids, [ids]]);
	});

	it("are never some of the archive: a page that fails leaves none of it, until all is there", async () => {
		let fails = true;
		const { value, told, end } = await followed(async (bring) => {
			if (!fails) return setTimeout(bring);
			fails = false;
			throw new Error("cut off");
		});
		assert.deepEqual(value, ids.slice(0, 1));
		for (let tries = 0; told.length < 2 && tries < 200; tries++) await new Promise((next) => setTimeout(next, 20));
		end();
		assert.deepEqual(told, [ids.slice(0, 1), ids]);
	});
});

describe("on the wire", () => {
	let w: World;
	let wires: Wire[];
	const join = (name: string, role: "viewer" | "participant" | "editor" | "admin") =>
		person(w.server, { name, in: [w.project], role }, context);
	const open = async (by: PagePerson) => {
		const wire = await w.wire(by);
		wires.push(wire);
		return wire;
	};
	const setPrivate = (session: SessionId, on: boolean) =>
		w.things((things) => things.setPrivate({ workspace: session, private: on }, context));
	/** Waits until `wire` shows exactly `titles`. */
	const shows = async (wire: Wire, titles: string[]) => {
		const end = Date.now() + 20_000;
		while (Date.now() < end) {
			if (wire.titles().toSorted().join() === titles.toSorted().join()) return;
			await new Promise((next) => setTimeout(next, 20));
		}
		assert.deepEqual(wire.titles().toSorted(), titles.toSorted());
	};

	beforeEach(async () => {
		w = new World();
		wires = [];
		await w.open([CHECK]);
	});
	afterEach(async () => {
		for (const wire of wires) await wire.close();
		await w.close();
	});

	it("nobody gets a branch whose session they may not open, nor a path or a command without edit", async () => {
		const hidden = await w.started("Hidden plan", "a");
		const plain = await w.started("Open plan", "b");
		await setPrivate(hidden.session, true);
		const secrets = [hidden.session, "Hidden plan", "hidden-plan"];
		const inside = [w.source, plain.worktree, "secret-check-command", w.base];
		for (const [name, role] of [
			["Vic", "viewer"],
			["Pam", "participant"],
			["Edi", "editor"],
		] as const) {
			const wire = await open(await join(name, role));
			await shows(wire, ["Open plan"]);
			for (const text of [...secrets, ...inside]) assert.equal(wire.got().includes(text), false, `${name}: ${text}`);
			for (const text of [plain.session, "Open plan"])
				assert.equal(wire.got().includes(text), true, `${name}: ${text}`);
			assert.equal(wire.held.settings, undefined);
			assert.equal(wire.held.target?.value, "main");
		}
		// An Admin configures it: the paths and commands are theirs, and an Admin passes Private.
		const admin = await open(await join("Ada", "admin"));
		await shows(admin, TITLES);
		// What the others must not get is found by the same search here.
		for (const text of [...secrets, plain.worktree]) assert.equal(admin.got().includes(text), true, `Ada: ${text}`);
		const owner = await open(w.owner);
		await shows(owner, TITLES);
		// A guest of one session has no role in the project.
		const guest = await person(w.server, { name: "Gus", in: [plain.session], role: "participant" }, context);
		const one = await open(guest);
		await new Promise((next) => setTimeout(next, 1_500));
		for (const text of [...secrets, ...inside]) assert.equal(one.got().includes(text), false, `Gus: ${text}`);
	});

	it("what the lander ran and what that printed is for edit alone, and nothing of a Private branch's landing", async () => {
		await w.edit((edit, ctx) => edit.configure({ checks: ["echo printed-secret && test ! -e bad.txt"] }, ctx));
		const ids = new Map<string, SubmissionId>();
		for (const [title, call] of [
			["Hidden plan", "a"],
			["Open plan", "b"],
		] as const) {
			const { session, worktree } = await w.started(title, call);
			commit(worktree, "bad.txt", `${call}\n`);
			ids.set(title, (await w.submit(session)).submission);
			await w.branch("the refusal", ({ state }) => state === "failed", title);
			if (title === "Hidden plan") await setPrivate(session, true);
		}
		const [hidden, plain] = [ids.get("Hidden plan")!, ids.get("Open plan")!];
		const record = (by: PagePerson, submission: SubmissionId) =>
			w.as(by, async (ctx) => {
				const held = await ctx.get(RepositoryKind.contract, { workspace: w.project, thing: w.repository });
				return withTicks(held, "read")!.record({ submission }, ctx);
			});
		for (const [name, role] of [
			["Vic", "viewer"],
			["Edi", "editor"],
		] as const) {
			const by = await join(name, role);
			const wire = await open(by);
			await shows(wire, ["Open plan"]);
			while (!wire.got().includes(plain)) await new Promise((next) => setTimeout(next, 20));
			for (const text of [hidden, "printed-secret", "bad.txt"])
				assert.equal(wire.got().includes(text), false, `${name}: ${text}`);
			const seen = await record(by, plain);
			assert.deepEqual([seen.logged?.outcome, seen.logged?.reason], ["failed", "the check failed"]);
			assert.deepEqual([seen.outputs, seen.logged?.steps.map(({ command }) => command).join("")], [[], ""]);
			await assert.rejects(record(by, hidden), /there is no such landing/);
		}
		// What the others must not get is there for an owner.
		assert.equal((await record(w.owner, hidden)).outputs[0]?.text, "printed-secret");
	});

	it("the lines a landing brought go to who sees the landing", async () => {
		for (const [title, call, text] of [
			["Hidden plan", "a", "one\ntwo\nthree\n"],
			["Open plan", "b", "zero\n"],
		] as const) {
			const { session, worktree } = await w.started(title, call);
			commit(worktree, `${call}.txt`, text);
			if (call === "b") commit(worktree, "file.txt", "other\nwords\n");
			await w.submit(session);
			await w.branch("the landing", ({ state }) => state === "landed", title);
			if (title === "Hidden plan") await setPrivate(session, true);
		}
		const lines = (by: PagePerson) =>
			w.as(by, async (ctx) => {
				const held = await ctx.get(LandedLines, {});
				const said = await held.of({ workspace: w.project, repository: w.repository }, ctx);
				return said.map(({ added, removed }) => `+${added} -${removed}`);
			});
		assert.deepEqual(await lines(w.owner), ["+3 -1", "+3 -0"]);
		assert.deepEqual(await lines(await join("Vic", "viewer")), ["+3 -1"]);
		const elsewhere = await person(w.server, { name: "Gus", in: [w.starter], role: "participant" }, context);
		assert.deepEqual(await lines(elsewhere).catch(() => "refused"), "refused");
	});

	it("a Viewer gets the repository's name on GitHub, never the password in its address or its folder", async () => {
		// Another `gh` than this machine's.
		const bin = pathOf(w.base, "bin");
		mkdirSync(bin);
		const answer = JSON.stringify({ nameWithOwner: "Acme/greeter", visibility: "PRIVATE" });
		writeFileSync(pathOf(bin, "gh"), `#!/bin/sh\necho '${answer}'\n`, { mode: 0o700 });
		const { PATH } = process.env;
		process.env.PATH = `${bin}${delimiter}${PATH}`;
		try {
			git(w.source, "remote", "add", "origin", "https://ann:secret-token@github.com/acme/greeter.git");
			const wire = await open(await join("Vic", "viewer"));
			await shows(wire, []);
			const github = await until(wire.held.github!, (found) => found?.visibility === "private", context);
			assert.deepEqual(github, { name: "Acme/greeter", visibility: "private" });
			assert.equal(wire.got().includes("Acme/greeter"), true);
			for (const text of ["secret-token", w.source]) assert.equal(wire.got().includes(text), false, text);
		} finally {
			process.env.PATH = PATH;
		}
	});

	it("follows Private, roles, landings and archives while it is open", async () => {
		const { session, worktree } = await w.started("Hidden plan", "a");
		await w.started("Open plan", "b");
		const viewer = await join("Vic", "viewer");
		const wire = await open(viewer);
		await shows(wire, TITLES);
		for (const text of [session, "Hidden plan"]) assert.equal(wire.got().includes(text), true, text);
		await setPrivate(session, true);
		await shows(wire, ["Open plan"]);
		// Nothing more of it comes, whatever happens to it.
		wire.forget();
		commit(worktree, "secret.txt", "secret\n");
		await w.submit(session);
		const [request] = await w.asked(w.owner);
		await w.reply(w.owner, request!.request, "Not this secret");
		await w.branch("the refusal", ({ state }) => state === "failed", "Hidden plan");
		// Something of another branch comes after it, so that would have come too.
		const { session: shown } = await w.branch("the other", () => true, "Open plan");
		await w.call(shown!, (work, ctx) => work.conclude({ note: "Done" }, ctx));
		while (!wire.got().includes("closed")) await new Promise((next) => setTimeout(next, 20));
		for (const text of [session, "Hidden plan", "hidden-plan", "Not this secret", "secret.txt"])
			assert.equal(wire.got().includes(text), false, text);
		await setPrivate(session, false);
		await shows(wire, TITLES);
		// Archived, it stays theirs to see: its session is in their archive.
		await w.archive(session, true);
		await shows(wire, TITLES);
		const party = { kind: "person", person: viewer.person } as const;
		await w.things((things) => things.unsetRole({ workspace: w.project, party }, context));
		while (wire.held.state.value.kind === "live") await new Promise((next) => setTimeout(next, 20));
		wire.forget();
		await w.archive(session, false);
		await new Promise((next) => setTimeout(next, 500));
		assert.equal(wire.got().includes("Hidden plan"), false);
	});

	it("which sessions are there and wait for people: only of those a reader may open, whoever may answer", async () => {
		const hidden = await w.started("Hidden plan", "a");
		const plain = await w.started("Open plan", "b");
		const quiet = await w.started("Quiet plan", "c");
		const question = { text: "It is open.", questions: [{ text: "Which?", kind: "text" }] };
		const asks = await w.scripted(["", callAnswer("ask", question)]);
		for (const { session } of [hidden, plain]) {
			await w.answered(session);
			await w.use(session, asks);
			await w.say(session, "Ask");
		}
		while ((await w.inbox(w.owner)).length < 2) await new Promise((next) => setTimeout(next, 30));
		await setPrivate(hidden.session, true);
		const sessions = [hidden.session, plain.session, quiet.session];
		const now = (by: PagePerson) =>
			w.as(by, async (ctx) => {
				const held = await ctx.get(SessionsNow, {});
				return { there: await held.there({ sessions }, ctx), asking: await held.asking({ sessions }, ctx) };
			});
		assert.deepEqual(await now(w.owner), { there: sessions, asking: [hidden.session, plain.session] });
		const viewer = await join("Vic", "viewer");
		const seen = { there: [plain.session, quiet.session], asking: [plain.session] };
		assert.deepEqual(await now(viewer), seen);
		await w.archive(quiet.session, true);
		assert.deepEqual((await now(viewer)).there, seen.there);
		// One gone and one new is another set too, of the same size.
		const open = () => w.as(w.owner, async (ctx) => (await ctx.get(SessionsNow, {})).open.value);
		const before = await open();
		await w.things((things) => things.removeWorkspace({ workspace: quiet.session }, context));
		await w.started("New plan", "d");
		assert.notEqual(await open(), before);
		// A stranger, and an agent, which has no sidebar.
		const nobody = await person(w.server, { name: "Nell", in: [] }, context);
		assert.deepEqual(await now(nobody), { there: [], asking: [] });
		await assert.rejects(w.as({ kind: "worker", session: plain.session }, (ctx) => ctx.get(SessionsNow, {})));
	});

	it("a finished branch stays its readers' behind more archived sessions than one page has, also asked once", async () => {
		const hidden = await w.started("Hidden plan", "a");
		const plain = await w.started("Open plan", "b");
		await setPrivate(hidden.session, true);
		for (const { session } of [hidden, plain]) await w.archive(session, true);
		// Pi Roam's archive list has pages of 50, the newest first.
		for (let count = 0; count < 60; count++) {
			const session = await w.session(`Old ${count}`);
			// It is refused while the session is still being made.
			while (!(await w.archived(session))) await w.archive(session, true).catch(() => {});
		}
		const viewer = await join("Vic", "viewer");
		const sessions = [hidden.session, plain.session];
		const there = await w.as(viewer, async (ctx) => (await ctx.get(SessionsNow, {})).there({ sessions }, ctx));
		assert.deepEqual(there, [plain.session]);
		// What the starter may write down of each: nobody who reads there is taken to be kept out of the open one.
		const kept = await w.asServer(async (ctx) => {
			const readers = await readersOf(w.starter, ctx);
			return [readers.length, ...sessions.map((session) => readers.some((open) => !open.has(session)))];
		});
		assert.deepEqual(kept, [1, true, false]);
	});

	it("the handoff card: the start's prompt only with Configure on the session, its starter only to who may open that", async () => {
		const { session } = await w.started("Open plan", "a");
		await w.answered(session);
		await setPrivate(w.starter, true);
		const asked = (by: PagePerson, of = session) =>
			w.as(by, async (ctx) => {
				const prompt = withTicks(await ctx.get(StartPrompt, { session: of }), "configure");
				const main = { conversation: ROOT_MAIN };
				if (prompt === undefined) return undefined;
				const [size, read] = [await prompt.size(main, ctx), await prompt.read(main, ctx)];
				return { size, read, scripts: await prompt.scripts(main, ctx) };
			});
		for (const role of ["viewer", "participant", "editor"] as const) {
			const by = await join(role, role);
			const wire = await open(by);
			await shows(wire, ["Open plan"]);
			assert.equal(wire.got().includes(w.starter), false, `${role}: who started it`);
			assert.equal(wire.held.branches?.value.rows[0]?.startedBy, "", role);
			if (role !== "editor") {
				assert.equal(await asked(by), undefined, role);
				continue;
			}
			const { size, read, scripts } = (await asked(by))!;
			assert.match(
				read!.sections.find(({ name }) => name === "branch")!.text,
				/This session is the branch "Open plan"/,
			);
			assert.equal(read!.tools.length > 0, true);
			assert.deepEqual(size, { sections: tokensOf(read!.sections), tools: tokensOf(read!.tools) });
			const own = scripts.find(({ plugin }) => plugin === "ultimate.branches")!;
			assert.equal(
				own.tools.some(({ name }) => name === "repository.list"),
				true,
			);
			assert.equal(
				read!.tools.some(({ name }) => name === "ultimate__branches__repository__submit"),
				true,
			);
			await assert.rejects(asked(by, w.starter), "a session they may not open");
		}
		const nobody = await person(w.server, { name: "Nell", in: [] }, context);
		await assert.rejects(asked(nobody));
		const owner = await open(w.owner);
		await shows(owner, ["Open plan"]);
		assert.equal(owner.held.branches?.value.rows[0]?.startedBy, w.starter);
	});

	it("a wait: said of one's own branch or one it started, for one it may see; its title only to who may open that", async () => {
		const hidden = await w.started("Hidden plan", "a");
		const plain = await w.started("Open plan", "b");
		const idOf = async (title: string) => (await w.branch(title, () => true, title)).branch;
		const [target, waiting] = [await idOf("Hidden plan"), await idOf("Open plan")];
		const say = (session: SessionId, args: { branch?: typeof target; for: typeof target }) =>
			w.call(session, (work, ctx) => work.wait(args, ctx));
		// Neither sees the other: they may not say it of themselves, nor of one they didn't start.
		await assert.rejects(say(plain.session, { for: target }), /you see no such branch/);
		await assert.rejects(say(hidden.session, { branch: waiting, for: target }), /there is no such branch/);
		assert.deepEqual(await say(w.starter, { branch: waiting, for: target }), { waiting: true, reason: "" });
		await assert.rejects(say(w.starter, { branch: target, for: waiting }), /neither would go on/);
		await setPrivate(hidden.session, true);
		const viewer = await open(await join("Vic", "viewer"));
		await shows(viewer, ["Open plan"]);
		assert.equal(viewer.held.branches?.value.rows[0]?.waitsFor, "");
		for (const text of [target, "Hidden plan"]) assert.equal(viewer.got().includes(text), false, text);
		const owner = await open(w.owner);
		await shows(owner, TITLES);
		assert.equal(owner.held.branches?.value.rows.find(({ title }) => title === "Open plan")?.waitsFor, target);
		// What wakes it stands in its transcript, which the Viewer reads.
		await w.call(w.starter, (work, ctx) => work.conclude({ branch: target, note: "No" }, ctx));
		const woken = (await w.inputs(plain.session, /Your wait for a private branch/)).join();
		for (const text of [hidden.session, "Hidden plan"]) assert.equal(woken.includes(text), false, text);
		await w.branch("the end of its wait", ({ waitsFor }) => waitsFor === null, "Open plan");
	});

	it("an agent gets its own branch and those it started; names nobody the others", async () => {
		const mine = await w.started("Hidden plan", "a");
		await w.started("Open plan", "b");
		const listed = (session: SessionId) =>
			w.call(session, async (work, ctx) => {
				const watch = await work.branches.watch(ctx);
				await watch.stop();
				return watch.value.rows.map(({ title }) => title).toSorted();
			});
		assert.deepEqual(await listed(w.starter), TITLES);
		assert.deepEqual(await listed(mine.session), ["Hidden plan"]);
	});

	it("answers, refusals and messages tell no path, command or hidden session either", async () => {
		const { worktree } = await w.started("Hidden plan", "a");
		const { branch } = await w.branch("it", () => true);
		await setPrivate(w.starter, true);
		const editor = await join("Edi", "editor");
		writeFileSync(`${worktree}/notes.txt`, "mine\n");
		const concluded = await w.finish((finish, ctx) => finish.conclude({ branch, note: "No" }, ctx), editor);
		assert.deepEqual([concluded.startedBy, concluded.worktree], ["", ""]);
		const kept = await w.branch("it kept", ({ cleanup }) => cleanup.state === "kept");
		const discarded = await w.finish(
			(finish, ctx) => finish.discard({ branch, work: kept.cleanup.work }, ctx),
			editor,
		);
		assert.deepEqual([discarded.startedBy, discarded.worktree], ["", ""]);
		await w.branch("the cleanup", ({ cleanup }) => cleanup.state === "done");

		await w.edit((edit, ctx) => edit.configure({ setup: ["echo secret-output; exit 3"] }, ctx));
		await w.call(w.starter, (work, ctx) => work.start({ title: "Broken", prompt: "Do", call: "b" }, ctx));
		const told = (await w.inputs(w.starter, /Broken.*could not start/)).join();
		git(w.source, "branch", "-m", "main", "trunk");
		const refused = await w
			.call(w.starter, (work, ctx) => work.start({ title: "No target", prompt: "Do", call: "c" }, ctx))
			.then(() => "", String);
		assert.match(refused, /target branch main is missing/);
		for (const text of [w.base, "secret-output", "exit 3"])
			assert.equal(`${told}${refused}`.includes(text), false, text);
	});

	it("a branch on another machine: its name, folder and errors as a path is, to who configures", async () => {
		await w.close();
		w = new World();
		await w.openWithBox([CHECK]);
		const { session, worktree } = await w.started("Open plan", "a", undefined, "Box");
		const inside = [worktree, "ultimate-branches", '"Box"', w.base, "secret-check-command"];
		const readers = await Promise.all(
			(["viewer", "participant", "editor"] as const).map(async (role) => open(await join(role, role))),
		);
		const admin = await open(await join("Ada", "admin"));
		for (const wire of [...readers, admin]) await shows(wire, ["Open plan"]);
		const own = await w.call(session, async (work) => work.mine.value);
		assert.deepEqual([own?.machine, own?.worktree], ["Box", worktree]);
		// What git says of a clone that broke names its folder.
		git(`${w.base}/home/${worktree.slice(2)}`, "worktree", "add", "--quiet", "--detach", `${w.base}/beside`);
		writeFileSync(`${w.base}/home/${worktree.slice(2)}/.git/HEAD`, "");
		await w.call(session, (work, ctx) => work.conclude({ note: "No" }, ctx));
		const kept = await w.branch("it kept", ({ cleanup }) => cleanup.state === "kept");
		assert.equal(kept.machine, "Box");
		for (const wire of readers) {
			while (!wire.got().includes('"kept"') && !wire.got().includes("kept"))
				await new Promise((next) => setTimeout(next, 20));
			for (const text of inside) assert.equal(wire.got().includes(text), false, text);
		}
		for (const text of [worktree, "Box"]) assert.equal(admin.got().includes(text), true, `Ada: ${text}`);
		const told = (await w.inputs(w.starter, /is finished but kept/)).join();
		for (const text of [worktree, w.base]) assert.equal(told.includes(text), false, text);
	});

	it("a stop is told in plain words to who sees the branch; what the failure says and the question, to owners", async () => {
		const DETAIL = "Expected property name";
		const { session } = await w.started("Hidden plan", "a", "Secret topic");
		const shown = await w.started("Open plan", "b", "Open topic");
		await setPrivate(session, true);
		const readers = await Promise.all(
			(["viewer", "participant", "editor"] as const).map(async (role) => {
				const by = await join(role, role);
				return { role, by, wire: await open(by) };
			}),
		);
		const ada = await join("Ada", "admin");
		const admin = await open(ada);
		await shows(admin, TITLES);
		for (const { wire } of readers) await shows(wire, ["Open plan"]);
		for (const each of [session, shown.session]) await w.breaks(each);
		await w.asked(w.owner, 2);
		const arrived = async (wire: Wire, text: string) => {
			for (const end = Date.now() + 10_000; !wire.got().includes(text) && Date.now() < end; )
				await new Promise((next) => setTimeout(next, 20));
			assert.equal(wire.got().includes(text), true, text);
		};
		for (const { role, by, wire } of readers) {
			await arrived(wire, "its run failed: the model answered with an error");
			await arrived(wire, "Open topic");
			for (const text of [session, "Hidden plan", "Secret topic", DETAIL])
				assert.equal(wire.got().includes(text), false, `${role}: ${text}`);
			assert.deepEqual(await w.inbox(by), [], role);
		}
		await arrived(admin, "Secret topic");
		assert.equal(admin.got().includes(DETAIL), false, "an Admin reads it in the session, not here");
		assert.deepEqual(await w.inbox(ada), []);
		// The search finds what an owner gets.
		assert.match(JSON.stringify(await w.inbox(w.owner)), new RegExp(DETAIL));
		const told = (await w.inputs(w.starter, /Open plan.*stopped before a landing/)).join();
		for (const text of [DETAIL, w.base]) assert.equal(told.includes(text), false, text);
	});
});
