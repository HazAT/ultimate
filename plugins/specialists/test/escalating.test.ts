// Who reads a person's words that a specialist's chat escalates, on a real server: they go whole to the project's @ultimate
// only while everybody who reads @ultimate's chat may open the chat they were said in.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { after, before, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	idOf,
	type SessionId,
	ThingsList,
	until,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { AgentConversation, ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, person, within } from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView, EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { StandingKind } from "../../agent/contract.ts";
import { commit, World } from "../../branches/test/world.ts";
import { SpecialistChats } from "../contract.chats.ts";
import { SpecialistsKind, Wish } from "../contract.ts";
import { ASK_ULTIMATE } from "../names.ts";

const w = new World();
let designer: SessionId;
let ultimate: SessionId;

const entriesOf = (session: SessionId, what: string, done: (entries: readonly EntryRecord[]) => boolean) =>
	w.asServer(async (ctx) => {
		const feed = withTicks(await ctx.get(AgentConversation, { session, conversation: ROOT_MAIN }), "read")!;
		const view = await until(
			feed.view,
			(now) => done((now as ConversationView | null)?.entries ?? []),
			within(what, ctx),
		);
		return (view as ConversationView).entries as EntryRecord[];
	});
const said = (text: string) => (entries: readonly EntryRecord[]) =>
	entries.some((entry) => JSON.stringify(entry).includes(text));
const answers = async (session: SessionId) =>
	(await entriesOf(session, "it", () => true)).filter(({ kind }) => kind === "pi.assistant").length;
const escalate = (words: string) =>
	callAnswer(ASK_ULTIMATE, { text: `> **Owner:** ${words}\n\nThey want it seen to.`, quoted: true });

/** Has the designer's next run escalate `words`, after the answers it gave already. */
async function escalating(words: string, then: string): Promise<void> {
	const before = Array.from({ length: await answers(designer) }, () => "(answered)");
	await w.use(designer, await w.scripted([...before, escalate(words), then]));
	await w.say(designer, words);
	await entriesOf(designer, "its run", said(then));
}

before(async () => {
	await w.open([]);
	mkdirSync(join(w.source, ".pi/specialists"), { recursive: true });
	commit(
		w.source,
		".pi/specialists/designer.md",
		"---\nname: Designer\ndescription: Designer work\ntools: read\n---\nYou do Designer work.\n",
	);
	await w.as(w.owner, async (ctx) => {
		const make = withTicks(await ctx.get(Workspace, { workspace: w.project }), "make")!;
		const { thing } = await make.makeThing({ kind: StandingKind.name, name: "@ultimate", input: {} }, ctx);
		const ref = await ctx.get(StandingKind.contract, { workspace: w.project, thing: thing as never });
		ultimate = (await until(ref.session!, (session) => session !== null, within("@ultimate", ctx)))!;
	});
	await (await w.server.client(w.owner, context)).root(async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: w.project, kind: SpecialistsKind.name, from: "" });
		const [row] = (await until(things.list, ({ rows }) => rows.length > 0, within("the thing", ctx))).rows;
		const held = await ctx.get(SpecialistsKind.contract, {
			workspace: w.project,
			thing: idOf(SpecialistsKind, row!)!,
		});
		await until(
			withTicks(held, "read")!.specialists,
			(all) => all.some(({ is }) => is !== null),
			within("the file read", ctx),
		);
	}, context);
	designer = (
		await w.as(w.owner, async (ctx) =>
			(await ctx.get(SpecialistChats, { project: w.project })).start({ id: "designer", subject: "case" }, ctx),
		)
	).session;
});
after(() => w.close());

it("brings a person's words to @ultimate while its readers may open the chat they were said in", async () => {
	await escalating("Open words for everybody", "Escalated.");
	await entriesOf(ultimate, "the wish", (all) =>
		all.some((entry) => entry.kind === Wish.kind && said("Open words for everybody")([entry])),
	);
});

it("keeps them in the chat once somebody who reads @ultimate may not open it", async () => {
	const rita = await person(w.server, { name: "Rita", in: [w.project], role: "viewer" }, context);
	await w.as(w.owner, async (ctx) => {
		const share = withTicks(await ctx.get(Workspace, { workspace: designer }), "share")!;
		await share.setRole({ party: { kind: "person", person: rita.person }, role: "none" }, ctx);
	});
	await escalating("Words that stay here", "Kept.");
	assert.ok(said("a person's words stay here")(await entriesOf(designer, "it", () => true)), "refused");
	const there = await entriesOf(ultimate, "it", () => true);
	assert.ok(!said("Words that stay here")(there), "no quote reaches @ultimate");
});
