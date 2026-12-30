// A load that only cut sessions off is news: left in @ultimate's chat, it wakes nobody.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { withTicks } from "@earendil-works/pi-roam/v1";
import { AgentConversation, ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";
import { mainOf } from "../../shared/agents.ts";
import { LoadProblemEntry } from "../contract.ts";
import { Notes } from "../notes.ts";
import { open, ultimate, w } from "./landed.ts";

beforeEach(open);
afterEach(() => w.close());

it("leaves a note that starts no run, read with the next message", async () => {
	const kinds = () =>
		w.asServer(async (ctx) => {
			const feed = await ctx.get(AgentConversation, { session: ultimate, conversation: ROOT_MAIN });
			const view = withTicks(feed, "read")!.view.value as ConversationView | null;
			return (view?.entries ?? []).map(({ kind }) => kind);
		});
	const data = { kind: "failed", commit: "abc", lines: "", cut: { sessions: [], alone: true } };
	const leave = () =>
		w.asServer(async (ctx) => {
			const conversation = (await mainOf(ultimate, ctx))!;
			const text = "Connection lost, nothing to repair.";
			await (await ctx.get(Notes, { session: ultimate })).leave({ conversation, id: "cut:abc", text, data }, ctx);
		});
	await leave();
	// The same id again leaves nothing more.
	await leave();
	await w.inputs(ultimate, /nothing to repair/);
	await new Promise((next) => setTimeout(next, 2_000));
	const after = await kinds();
	assert.equal(after.at(-1), LoadProblemEntry.kind);
	assert.equal(after.filter((kind) => kind === LoadProblemEntry.kind).length, 1);
	await w.say(ultimate, "Anything new?");
	await w.answered(ultimate);
	const inputs = await w.inputs(ultimate, /Anything new/);
	const note = inputs.findIndex((input) => /nothing to repair/.test(input));
	assert.ok(note >= 0 && note < inputs.findIndex((input) => /Anything new/.test(input)));
});
