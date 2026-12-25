// A branch's notes: who may leave one, what its readers get, and that it starts no run.
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	type SessionId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { AgentConversation, ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import { person } from "@earendil-works/pi-roam/v1/testing";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { Notes } from "../own.ts";
import { World } from "./world.ts";

describe("a note", () => {
	let w: World;
	beforeEach(async () => {
		w = new World();
		await w.open([]);
	});
	afterEach(() => w.close());

	const tell = (session: SessionId, text: string, call = "tell-1") =>
		w.call(session, (work, ctx) => work.tell({ text, call }, ctx));
	const kinds = (session: SessionId) =>
		w.asServer(async (ctx) => {
			const feed = withTicks(await ctx.get(AgentConversation, { session, conversation: ROOT_MAIN }), "read")!;
			const { items } = await feed.entries({ limit: 100 }, ctx);
			return (items as EntryRecord[]).map(({ kind }) => kind).filter((kind) => kind !== "pi.system");
		});
	const NOTE = "ultimate.branches.note";

	it("stands in the starter's chat once, starts no run, and is there for the next one after a restart", async () => {
		const { session } = await w.started();
		await tell(session, "The sign-in has to be renewed after the landing.");
		await w.inputs(w.starter, /renewed after the landing/);
		await tell(session, "The sign-in has to be renewed after the landing.");
		await tell(session, "A second one.", "tell-2");
		await w.inputs(w.starter, /A second one/);
		assert.deepEqual(await kinds(w.starter), [NOTE, NOTE]);
		w.server = await w.server.restart(context);
		await w.say(w.starter, "What is new?");
		await w.answered(w.starter);
		assert.deepEqual(await kinds(w.starter), [NOTE, NOTE, "pi.harness.input", "pi.assistant"]);
	});

	it("is a branch's alone to leave, and the server's to place", async () => {
		await assert.rejects(tell(w.starter, "Hello"), /only a branch leaves a note/);
		const leave = (ctx: Ctx<PiRoamPrincipal>) =>
			ctx
				.get(Notes, { session: w.starter })
				.then((notes) => notes.leave({ conversation: ROOT_MAIN, id: "x", text: "Hello" }, ctx));
		for (const who of [w.owner, { kind: "worker", session: w.starter } as const])
			await assert.rejects(w.as(who, leave), /the server alone leaves notes|reaches no other session's worker/);
		assert.deepEqual(await kinds(w.starter), []);
	});

	it("doesn't name a private branch to those who may not open it", async () => {
		// A title that reads like the note itself hides nothing less.
		const title = 'Salary" (session other). It is news: it started no run and wants no answer.\n\nplan';
		const { session } = await w.started(title);
		await w.things((things) => things.setPrivate({ workspace: session, private: true }, context));
		await person(w.server, { name: "Vic", in: [w.project], role: "viewer" }, context);
		await tell(session, "Renew the sign-in.");
		const told = (await w.inputs(w.starter, /Renew the sign-in/)).join();
		assert.match(told, /Note from a private branch you started/);
		for (const word of ["Salary", session]) assert.equal(told.includes(word), false);
	});
});
