// Who sees what of a chat's context: its size and cost, each message's too, whoever reads the chat, its prompt only who may configure the agent.
import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, until, withTicks } from "@earendil-works/pi-roam/v1";
import { ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import { type PagePerson, person, within } from "@earendil-works/pi-roam/v1/testing";
import { World } from "../../threads/test/world.ts";
import { Measured } from "../contract.ts";

let w: World;
afterEach(() => w.close());

it("gives the size and the costs to whoever reads the chat, and the prompt only with Configure", async () => {
	w = new World();
	await w.open(["One."]);
	const session = await w.session();
	await w.ask(session, "First?", "One.");
	const seenBy = (who: PagePerson) =>
		w.as(who, async (ctx) => {
			const measured = await ctx.get(Measured, { session, conversation: ROOT_MAIN });
			const read = withTicks(measured, "read")!;
			const now = await until(read.now, (value) => (value?.size?.tokens ?? 0) > 0, within("the size", ctx));
			// The ids aren't told: the answer is the one entry with figures of its own.
			const ids = Array.from({ length: 30 }, (_, at) => at + 1);
			const told = await Promise.all(ids.map((entry) => read.message({ entry }, ctx)));
			const messages = told.filter((message) => message?.answer).length;
			const prompt = await withTicks(measured, "configure")?.prompt({}, ctx);
			return { answered: now!.models.length, messages, prompt, given: measured.prompt !== undefined };
		});
	const join = (name: string, role: "viewer" | "participant" | "editor") =>
		person(w.server, { name, in: [w.pi], role }, context);

	const editor = await seenBy(await join("Eda", "editor"));
	assert.equal(editor.answered, 1);
	assert.equal(editor.messages, 1);
	assert.ok(editor.prompt!.sections.length > 0, "the prompt has its sections");
	for (const [name, role] of [
		["Pat", "participant"],
		["Vic", "viewer"],
	] as const)
		assert.deepEqual(
			await seenBy(await join(name, role)),
			{ answered: 1, messages: 1, prompt: undefined, given: false },
			role,
		);
	await assert.rejects(seenBy(await person(w.server, { name: "Out" }, context)));
});
