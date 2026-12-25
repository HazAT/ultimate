// The test tool's runs on a real server: who may start and cancel one.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { type PagePerson, person, refused, thingsStore, within } from "@earendil-works/pi-roam/v1/testing";
import { Tests } from "../own.ts";
import { RunningTests, TestOutput } from "../running.ts";
import { TestsNow } from "../sidebar.ts";
import { answered, appears, code, runs, World } from "./world.ts";

const w = new World();
before(() => w.open());
after(() => w.close());

const read = (path: string) => readFileSync(path, "utf8");
/** The sessions whose tests run as `by`'s sidebar hears it, once `done` holds for them. */
const testing = (by: PagePerson, done: (now: Readonly<Record<string, number>>) => boolean = () => true) =>
	w.server.host.root(
		async (ctx) => until((await ctx.get(TestsNow, {})).since, done, within("the tests under way", ctx)),
		context,
		{ principal: by },
	);
const START = "return await tools.ultimate__crew__tools__test";

describe("a run", () => {
	it("is cancelled with everything it started, and only by its own session", async () => {
		const session = await w.session();
		const other = await w.session();
		const ready = join(w.folder, "cancel.ready");
		const { run } = await w.start(session, `sleep 600 & echo $! > ${ready}.tmp; mv ${ready}.tmp ${ready}; wait`);
		await appears(ready);
		assert.deepEqual(await w.tests(other, (tests, ctx) => tests.cancel({ run }, ctx)), { cancelled: 0 });
		assert.deepEqual(await w.tests(session, (tests, ctx) => tests.cancel({ run }, ctx)), { cancelled: 1 });
		assert.equal(runs(Number(read(ready))), false);
		// Nothing came for it: the next run's message is the first.
		await w.start(session, "true", { call: "call-2" });
		assert.deepEqual(
			(await w.ends(session)).map(({ command }) => command),
			["true"],
		);
	});
});

describe("a sidebar hears", () => {
	it("nothing of a session its reader may not open, and only the session and the time of others", async () => {
		const open = await w.session();
		const hidden = await w.session();
		const store = await thingsStore(w.server.host, context);
		await store.setPrivate({ workspace: hidden, private: true }, context);
		for (const session of [open, hidden]) await w.start(session, "sleep 600");
		const viewer = await person(w.server, { name: "Vic", in: [w.project], role: "viewer" }, context);
		const guest = await person(w.server, { name: "Gus", in: [hidden], role: "viewer" }, context);
		const nobody = await person(w.server, { name: "Nell", in: [] }, context);
		await testing(w.owner, (now) => open in now && hidden in now);
		assert.deepEqual(Object.keys(await testing(viewer, (now) => open in now)), [open]);
		assert.deepEqual(Object.keys(await testing(guest, (now) => hidden in now)), [hidden]);
		assert.deepEqual(await testing(nobody), {});
		// It goes the moment its reader may no longer open the session.
		await store.setPrivate({ workspace: open, private: true }, context);
		assert.deepEqual(await testing(viewer, (now) => !(open in now)), {});
		await assert.rejects(
			w.server.host.root((ctx) => ctx.get(TestsNow, {}), context, { principal: { kind: "worker", session: open } }),
		);
		for (const session of [open, hidden]) await w.tests(session, (tests, ctx) => tests.cancel({}, ctx));
	});
});

describe("a running test", () => {
	const as = <T>(who: PagePerson, act: (ctx: Parameters<Parameters<World["asServer"]>[0]>[0]) => Promise<T>) =>
		w.server.host.root(act, context, { principal: who });

	it("is seen by who may read the chat, with the end of its output, and by nobody else", async () => {
		const session = await w.session();
		const other = await w.session();
		const { run } = await w.start(session, "echo first line; sleep 600");
		const viewer = await person(w.server, { name: "Vera", in: [session], role: "viewer" }, context);
		const stranger = await person(w.server, { name: "Stan", in: [other], role: "admin" }, context);
		await as(viewer, async (ctx) => {
			const { tests } = await ctx.get(RunningTests, { session });
			const [test] = await until(tests, ({ length }) => length > 0, within("the test", ctx));
			assert.equal(test?.command, "echo first line; sleep 600");
			const { tail } = await ctx.get(TestOutput, { session, run });
			await until(tail, (now) => now === "first line\n", within("its output", ctx));
		});
		await assert.rejects(as(stranger, (ctx) => ctx.get(RunningTests, { session })));
		await assert.rejects(as(stranger, (ctx) => ctx.get(TestOutput, { session, run })));
		// By way of a chat they may read they get nothing of it either.
		await as(stranger, async (ctx) => {
			const { tests } = await ctx.get(RunningTests, { session: other });
			assert.deepEqual(await until(tests, () => true, within("no tests", ctx)), []);
			const { tail } = await ctx.get(TestOutput, { session: other, run });
			await new Promise((resolve) => setTimeout(resolve, 1_000));
			assert.equal(tail.value, "");
		});
		await w.tests(session, (tests, ctx) => tests.cancel({}, ctx));
	});

	it("is stopped by who may stop the agent, which hears who did", async () => {
		const session = await w.session();
		const { run } = await w.start(session, "echo so far; sleep 600");
		const viewer = await person(w.server, { name: "Vince", in: [session], role: "viewer" }, context);
		const pat = await person(w.server, { name: "Pat", in: [session], role: "participant" }, context);
		await refused(
			as(viewer, async (ctx) => (await ctx.get(RunningTests, { session })).stop({ run }, ctx)),
			"forbidden",
		);
		await as(pat, async (ctx) => {
			const { tail } = await ctx.get(TestOutput, { session, run });
			await until(tail, (now) => now !== "", within("its output", ctx));
			await (await ctx.get(RunningTests, { session })).stop({ run }, ctx);
		});
		const [end] = await w.ends(session);
		assert.deepEqual([end?.outcome, end?.reason, end?.tail], ["cut-off", "Pat", "so far"]);
	});
});

describe("who may start one", () => {
	it("wakes the agent of a session a Participant writes in", async () => {
		const session = await w.session([code(`${START}({ command: "echo hi" })`), "Started.", "It passed."]);
		const ann = await person(w.server, { name: "Ann", in: [session], role: "participant" }, context);
		await w.say(session, "Run the tests", ann);
		const entries = await w.entries(session, "the answer to the result", answered("It passed."));
		assert.equal((await w.ends(session))[0]?.outcome, "passed");
		assert.match(JSON.stringify(entries), /The test run passed \(exit 0\)/);
		// Ann writes to the agent; she starts no command herself.
		const client = await w.server.client(ann, context);
		await assert.rejects(client.root((ctx) => ctx.get(Tests, { session }), context));
	});

	it("refuses a session whose agents may not work on the machine, and another session's agents", async () => {
		const session = await w.session();
		const store = await thingsStore(w.server.host, context);
		await store.setSwitch({ workspace: session, item: { kind: "thing", thing: w.machine }, shown: false }, context);
		await refused(w.start(session, "touch refused"), "forbidden");
		const other = await w.session();
		await assert.rejects(
			w.server.host.root((ctx) => ctx.get(Tests, { session: other }), context, {
				principal: { kind: "worker", session },
			}),
		);
	});
});
