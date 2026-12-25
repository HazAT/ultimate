// What a side conversation hands to @ultimate: only a person's own page sends it, in that person's name, once, and only for
// somebody who may write in both sessions. On a real server.
import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	type SessionId,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { drawnInput, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { callAnswer, type PagePerson, person } from "@earendil-works/pi-roam/v1/testing";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { SET_FAMILIES } from "../own.ts";
import { DRAFT, HandedOver, type HandedOverData, Handoffs } from "../side.ts";
import { answered, code, resultsOf, sectionsOf, World } from "./world.ts";

const w = new World();
let ultimate: SessionId;
let side: SessionId;

before(async () => {
	await w.open();
	ultimate = await w.ultimate();
	side = await w.session([callAnswer(DRAFT, { text: "Greet by name." }), "Drafted."]);
});
after(() => w.close());

const member = (name: string, role: "participant" | "viewer", place: WorkspaceId) =>
	person(w.server, { name, in: [place], role }, context);
const hand = async (who: PagePerson, session: SessionId, draft: string, text: string) =>
	(await w.server.client(who, context)).root(async (ctx) => {
		await (await ctx.get(Handoffs, { session })).send({ draft, text }, ctx);
	}, context);
const sentTo = (entries: readonly EntryRecord[]) => entries.filter(({ kind }) => kind === HandedOver.kind);
const textOf = (entry: EntryRecord) => (drawnInput(entry)!.data as HandedOverData).text;
const refused = (what: RegExp) => (error: Error) => what.test(`${(error as { code?: string }).code} ${error.message}`);

it("drafts without sending, and sends what the person made of it, as theirs and once", async () => {
	const ann = await member("Ann", "participant", w.project);
	await w.setModel(ultimate, await w.model(["Heard."]));
	await w.say(side, "Hand this off", ann);
	const [result] = resultsOf(await w.entries(side, "the draft", answered("Drafted.")));
	assert.match(result!, /button that sends it/);
	assert.equal(sentTo(await w.entries(ultimate, "it", () => true)).length, 0);

	await hand(ann, side, "1", "Greet by name, in two languages.");
	const [entry] = sentTo(await w.entries(ultimate, "the handoff", answered("Heard.")));
	assert.equal(textOf(entry!), "Greet by name, in two languages.");
	const author = inputAuthor(entry!);
	assert.ok(author?.kind === "person" && author.person === ann.person && author.name === "Ann");

	for (const who of [ann, w.owner]) await assert.rejects(hand(who, side, "1", "Something else."), refused(/invalid/));
	await hand(w.owner, side, "2", "The next one.");
	const entries = await w.entries(ultimate, "the next", (now) => sentTo(now).length >= 2);
	assert.deepEqual(sentTo(entries).map(textOf), ["Greet by name, in two languages.", "The next one."]);
});

it("sends for nobody who may not write in both, and for no agent", async () => {
	const before = sentTo(await w.entries(ultimate, "it", () => true)).length;
	const viewer = await member("Vic", "viewer", w.project);
	const guest = await member("Gus", "participant", side);
	const stranger = await member("Sam", "participant", await w.makeProject("Other"));
	// May write to @ultimate, and only read here.
	const reader = await member("Uma", "participant", ultimate);
	await w.asOwner(async (ctx) => {
		const share = withTicks(await ctx.get(Workspace, { workspace: side }), "share")!;
		await share.setRole({ party: { kind: "person", person: reader.person }, role: "viewer" }, ctx);
	});
	for (const who of [viewer, guest, reader, stranger])
		await assert.rejects(hand(who, side, "3", "Do it."), refused(/forbidden/));
	for (const session of [side, ultimate])
		await assert.rejects(
			w.server.host.root(
				async (ctx) => (await ctx.get(Handoffs, { session: side })).send({ draft: "3", text: "Do it." }, ctx),
				context,
				{
					principal: { kind: "worker", session },
				},
			),
			refused(/forbidden/),
		);
	await assert.rejects(hand(w.owner, ultimate, "3", "To itself."), refused(/forbidden/));
	assert.equal(sentTo(await w.entries(ultimate, "it", () => true)).length, before);
});

it("is no owner's typed word for what only an owner may have done", async () => {
	const past = (await w.entries(ultimate, "it", () => true)).filter(({ kind }) => kind === "pi.assistant");
	const call = code(`return await tools.${SET_FAMILIES}({ changes: { review: { model: "faux-1" } } })`);
	await w.setModel(ultimate, await w.model([...past.map(() => "(answered)"), call, "Tried."]));
	await hand(w.owner, side, "4", "Run the reviewers on faux-1.");
	assert.match(
		resultsOf(await w.entries(ultimate, "the try", answered("Tried."))).at(-1)!,
		/only an owner of this Pi/,
	);
});

it("tells side conversations alone what they are", async () => {
	const other = await w.makeProject("Plain");
	const plain = await w.session(["Seen."], other);
	await w.say(plain, "Hello");
	const has = async (session: SessionId) => {
		const entries = await w.entries(session, "an answer", (now) => now.some(({ kind }) => kind === "pi.assistant"));
		return sectionsOf(entries).has("side_conversation");
	};
	assert.deepEqual([await has(side), await has(ultimate), await has(plain)], [true, false, false]);
});
