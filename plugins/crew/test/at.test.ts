// A message to another agent: only a person's own page brings it about and sends it, only where they may write; its answer is
// the one Pi Roam recorded for that very message; and its words stand only where everybody who reads may open the other chat.
// On a real server.
import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	type SessionId,
	ThingsList,
	until,
	uuidv7,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { mentionPart } from "@earendil-works/pi-roam/v1/mentions";
import { AgentConversation, AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, type PagePerson, person } from "@earendil-works/pi-roam/v1/testing";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { StandingKind } from "../../agent/contract.ts";
import {
	AgentMention,
	type AnsweredData,
	AnsweredEntry,
	AskedEntry,
	addressedIn,
	Crossings,
	CrossWorker,
	HeardEntry,
} from "../at.ts";
import { answered, World } from "./world.ts";

const w = new World();
let here: SessionId;
let there: SessionId;
let otherProject: WorkspaceId;

before(async () => {
	await w.open();
	here = await w.ultimate();
	otherProject = await w.makeProject("Weather");
	there = await (await w.server.client(w.owner, context)).root(async (ctx) => {
		const make = withTicks(await ctx.get(Workspace, { workspace: otherProject }), "make")!;
		const { thing } = await make.makeThing({ kind: StandingKind.name, name: "@ultimate", input: {} }, ctx);
		const ref = await ctx.get(StandingKind.contract, { workspace: otherProject, thing: thing as never });
		return (await withTicks(ref, "use")!.open({}, ctx)).session;
	}, context);
});
after(() => w.close());

const member = (name: string, role: "participant" | "viewer", ...places: WorkspaceId[]) =>
	person(w.server, { name, in: places, role }, context);

/** What the page does as `who` sends `text` from `from` to `to`. */
async function ask(who: PagePerson, text: string, { from = here, to = there, cross = uuidv7() as string } = {}) {
	await (await w.server.client(who, context)).root(async (ctx) => {
		const { conversation } = await (await ctx.get(Crossings, { session: from })).expect({ cross, to, text }, ctx);
		const feed = withTicks(await ctx.get(AgentConversation, { session: to, conversation }), "send")!;
		await feed.submit({ parts: [text], whenBusy: "steer", requestId: cross }, ctx);
	}, context);
	return cross;
}

const endsIn = (entries: readonly EntryRecord[], cross: string) =>
	entries
		.filter(({ kind }) => kind === AnsweredEntry.kind)
		.map(({ data }) => data as AnsweredData)
		.filter((data) => data.cross === cross);

/** What stands in `session` of message `cross` once `count` ends of it are there and its agent was told. */
async function ended(cross: string, session = here, count = 1): Promise<AnsweredData> {
	const heard = (now: readonly EntryRecord[]) =>
		now.filter(({ kind, data }) => kind === HeardEntry.kind && (data as { cross: string }).cross === cross);
	const entries = await w.entries(
		session,
		"what became of it",
		(now) => endsIn(now, cross).length >= count && heard(now).length >= count,
	);
	return endsIn(entries, cross).at(-1)!;
}

/** Has `session`'s agent answer with `script` from now on. */
async function script(session: SessionId, ...answers: string[]): Promise<void> {
	const past = (await w.entries(session, "it", () => true)).filter(({ kind }) => kind === "pi.assistant");
	await w.setModel(session, await w.model([...past.map(() => "(answered)"), ...answers], otherProject));
}

const refused = (what: RegExp) => (error: Error) => what.test(`${(error as { code?: string }).code} ${error.message}`);

it("arrives as the person's own words and brings their answer back without waking anybody", async () => {
	await script(there, "Three snapshots.");
	const cross = await ask(w.owner, "Is the backup done?");
	const end = await ended(cross);
	assert.deepEqual([end.end, end.said, end.label, end.which], ["answered", "Three snapshots.", "Weather", "other"]);
	const message = (await w.entries(there, "it", answered("Three snapshots."))).find(
		({ kind }) => kind === "pi.harness.input",
	);
	const author = inputAuthor(message);
	assert.ok(author?.kind === "person" && author.person === w.owner.person);
	const entries = await w.entries(here, "it", () => true);
	assert.equal(entries.filter(({ kind }) => kind === AskedEntry.kind).length, 1);
	assert.equal(entries.filter(({ kind }) => kind === "pi.assistant").length, 0);
});

it("takes the answer to that very message, whoever writes there as well", async () => {
	await script(there, "To the first.", "To mine.", "To the last.");
	await w.say(there, "First");
	await w.entries(there, "the first answer", answered("To the first."));
	const cross = await ask(w.owner, "Mine");
	await w.entries(there, "my answer", answered("To mine."));
	await w.say(there, "Last");
	await w.entries(there, "the last answer", answered("To the last."));
	assert.equal((await ended(cross)).said, "To mine.");
});

it("takes a question back for no answer", async () => {
	await script(there, callAnswer("ask", { text: "Which disk?", questions: [{ text: "Which?", kind: "text" }] }));
	assert.equal((await ended(await ask(w.owner, "Clean the disk"))).end, "asks");
});

it("lets nobody ask who may not write in both, and no agent", async () => {
	const onlyHere = await member("Ann", "participant", w.project);
	const viewer = await member("Vic", "viewer", w.project, otherProject);
	const onlyThere = await member("Tom", "participant", otherProject);
	const asking = async () =>
		(await w.entries(there, "it", () => true)).filter(({ kind }) => kind === "pi.harness.input").length;
	const before = await asking();
	for (const who of [onlyHere, viewer, onlyThere])
		await assert.rejects(ask(who, "Do it."), refused(/forbidden|denied/));
	await assert.rejects(ask(w.owner, "To itself.", { to: here }), refused(/forbidden/));
	// An id is its sender's own, and one message's.
	const cross = await ask(w.owner, "Once");
	await ended(cross);
	const both = await member("Bea", "participant", w.project, otherProject);
	for (const who of [both, w.owner]) await assert.rejects(ask(who, "Twice", { cross }), refused(/invalid/));
	for (const session of [here, there])
		await assert.rejects(
			w.server.host.root(
				async (ctx) =>
					(await ctx.get(Crossings, { session: here })).expect({ cross: "x", to: there, text: "Do it." }, ctx),
				context,
				{ principal: { kind: "worker", session } },
			),
			refused(/forbidden|denied/),
		);
	// Nor may anybody but the server put words into a chat.
	await assert.rejects(
		w.asOwner(async (ctx) =>
			(await ctx.get(CrossWorker, { session: here })).look(
				{ conversation: "1" as never, request: "x", known: null },
				ctx,
			),
		),
		refused(/forbidden|denied/),
	);
	assert.equal(await asking(), before + 1);
});

it("holds the words back while a reader may not open the other chat, until whoever asked brings them in", async () => {
	// Ann and Vic from before read here; Ann may not open the other chat.
	await script(there, "The bonus is 4711.");
	const cross = await ask(w.owner, "How much?");
	const held = await ended(cross);
	assert.deepEqual([held.end, held.said, held.label], ["held", "", ""]);
	const told = (await w.entries(here, "it", () => true)).filter(({ data }) =>
		JSON.stringify(data ?? "").includes(cross),
	);
	assert.ok(told.length >= 3 && !/4711|Weather/.test(JSON.stringify(told)));
	const bring = async (who: PagePerson) =>
		(await w.server.client(who, context)).root(
			async (ctx) => void (await (await ctx.get(Crossings, { session: here })).bring({ cross }, ctx)),
			context,
		);
	const other = await member("Max", "participant", w.project, otherProject);
	await assert.rejects(bring(other), refused(/forbidden/));
	await bring(w.owner);
	const now = await ended(cross, here, 2);
	assert.deepEqual([now.end, now.said], ["answered", "The bonus is 4711."]);
	await assert.rejects(bring(w.owner), refused(/forbidden/));
});

it("holds the words back where a reader's role on the other agent itself was taken away", async () => {
	// Whoever reads in this project reads both, until Eve keeps the session and loses its chat.
	const side = await w.session(["Seen."], otherProject);
	await script(there, "For everybody.", "Not for Eve.");
	assert.equal((await ended(await ask(w.owner, "First", { from: side }), side)).said, "For everybody.");
	const eve = await member("Eve", "participant", otherProject);
	await w.asOwner(async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: there, kind: AgentKind.name, from: "here" });
		const { rows } = await until(things.list, (list) => list.rows.length > 0, context);
		const share = withTicks(await ctx.get(Workspace, { workspace: there }), "share")!;
		const party = { kind: "person", person: eve.person } as const;
		await share.setRole({ party, role: "none", thing: rows[0]!.thing }, ctx);
	});
	const end = await ended(await ask(w.owner, "Second", { from: side }), side);
	assert.deepEqual([end.end, end.said, end.label], ["held", "", ""]);
});

it("knows whom a message begins with", () => {
	const name = mentionPart(AgentMention, { session: there, is: "other" }, "Weather");
	const kept = mentionPart(AgentMention, { session: there, is: "other", here: true }, "Weather");
	const to = (...parts: Parameters<typeof addressedIn>[0]) => {
		const found = addressedIn(parts);
		return found === undefined ? "here" : found.here ? "kept" : found.session;
	};
	assert.equal(to(name, " is it cold?"), there);
	assert.equal(to("> what you said\n\n", name, " look at this"), there);
	assert.equal(to("does this fit ", name, "?"), "here");
	// The same before and after its words are joined for sending.
	const pasted = { kind: "paste", text: "> one\n> two" };
	assert.deepEqual([to(pasted, "and", name), to("> one\n> twoand", name)], [there, there]);
	assert.deepEqual([to(pasted, "\nand ", name), to("> one\n> two\nand ", name)], ["here", "here"]);
	assert.equal(to(kept, " broke it"), "kept");
	assert.equal(to({ ...name, subject: { session: 1 } }, " hm"), "here");
});
