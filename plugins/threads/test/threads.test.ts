// Who may do what in a thread, on a real server with real session workers and a scripted model.
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, withTicks } from "@earendil-works/pi-roam/v1";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { person } from "@earendil-works/pi-roam/v1/testing";
import { World } from "./world.ts";

let w: World;
afterEach(() => w.close());
const open = async (...script: string[]) => {
	w = new World();
	await w.open(script);
	return w.session();
};

describe("threads", () => {
	it("follows the session's ticks: two people talk in one thread, a viewer only reads", async () => {
		const session = await open("One.", "Two.", "Three.");
		const one = await w.ask(session, "First?", "One.");
		const pat = await person(w.server, { name: "Pat", in: [w.pi], role: "participant" }, context);
		const vic = await person(w.server, { name: "Vic", in: [w.pi], role: "viewer" }, context);
		const out = await person(w.server, { name: "Out" }, context);
		const thread = await w.start(session, one, pat);
		await w.send(session, thread, "Pat asks", pat);
		await w.said(session, thread, "Pat's answer", (said) => said.at(-1)?.text === "Two.");
		await w.ask(session, "The owner asks", "Three.", thread);
		const [row] = await w.list(session, "the thread as Vic reads it", (threads) => threads[0]?.title !== "", vic);
		assert.deepEqual([row!.by, row!.title], [{ person: pat.person, name: "Pat" }, "Pat asks"]);
		const ticks = (who: typeof pat) =>
			w.threads(
				session,
				async (threads) =>
					(["read", "send", "configure", "archive"] as const).filter((tick) => withTicks(threads, tick)),
				who,
			);
		assert.deepEqual(await ticks(vic), ["read"]);
		const changes = ["start", "rename", "bring", "followModel", "close"] as const;
		const given = await w.threads(
			session,
			async (threads) => changes.filter((verb) => threads[verb] !== undefined),
			vic,
		);
		assert.deepEqual(given, [], "what a Viewer reads with changes nothing");
		assert.deepEqual(await ticks(pat), ["read", "send", "archive"]);
		await assert.rejects(ticks(out));
		await assert.rejects(w.as(out, (ctx) => ctx.get(AgentConversation, { session, conversation: thread })));
	});
});
