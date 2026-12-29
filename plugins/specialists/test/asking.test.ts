// Who may have a specialist ask another one, on a real server: only a run that answers a person's own message, never more than
// each person behind it may, and never into a Private chat. @ultimate gives one work the same way, and its question counts for
// the person behind it once. What it asks people on the way is news: the order stays open until the final answer to their reply.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { after, before, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	ThingsList,
	until,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation, ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, type PagePerson, person, within } from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView, EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { StandingKind } from "../../agent/contract.ts";
import { Ask, type AskId } from "../../ask/contract.ts";
import { commit, World } from "../../branches/test/world.ts";
import { SpecialistChats } from "../contract.chats.ts";
import { Answer, type AnswerData, Asked, type AskedData, SpecialistsKind } from "../contract.ts";
import { TASK } from "../names.ts";

const w = new World();
let pat: PagePerson;
let designer: SessionId;
let ultimate: SessionId;
const FILE = (name: string) =>
	`---\nname: ${name}\ndescription: ${name} work\ntools: read\n---\nYou do ${name} work.\n`;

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
const answers = async (session: SessionId) =>
	(await entriesOf(session, "it", () => true)).filter(({ kind }) => kind === "pi.assistant").length;
const said = (text: string) => (entries: readonly EntryRecord[]) =>
	entries.some((entry) => JSON.stringify(entry).includes(text));

/** Has `session`'s next run answer from `script`, after the answers it gave already. */
async function next(session: SessionId, script: string[]): Promise<void> {
	const before = Array.from({ length: await answers(session) }, () => "(answered)");
	await w.use(session, await w.scripted([...before, ...script]));
}
const ask = (specialist: string, subject: string) =>
	callAnswer("ask_specialist", { specialist, subject, text: `Something about ${subject}` });

/** Runs `fn` on `who`'s own connection, as their page does. */
const page = async <T>(who: PagePerson, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> =>
	(await w.server.client(who, context)).root(fn, context);

/** A chat with `id` started by `who`, about `subject`. */
const chat = (who: PagePerson, id: string, subject: string) =>
	w.as(who, async (ctx) => (await ctx.get(SpecialistChats, { project: w.project })).start({ id, subject }, ctx));

/** The composer's chats about `subject` that the owner sees, newest first. */
const composerChats = (subject: string) =>
	w.as(w.owner, async (ctx) => {
		const held = await ctx.get(SpecialistChats, { project: w.project });
		return held.specialists.value
			.find(({ id }) => id === "composer")!
			.chats.flatMap((each) => (each.subject === subject ? [each.session] : []));
	});

before(async () => {
	await w.open([]);
	mkdirSync(join(w.source, ".pi/specialists"), { recursive: true });
	commit(w.source, ".pi/specialists/designer.md", FILE("Designer"));
	commit(w.source, ".pi/specialists/composer.md", FILE("Composer"));
	await w.as(w.owner, async (ctx) => {
		const make = withTicks(await ctx.get(Workspace, { workspace: w.project }), "make")!;
		const { thing } = await make.makeThing({ kind: StandingKind.name, name: "@ultimate", input: {} }, ctx);
		const ref = await ctx.get(StandingKind.contract, { workspace: w.project, thing: thing as never });
		ultimate = (await until(ref.session!, (session) => session !== null, within("@ultimate", ctx)))!;
	});
	await page(w.owner, async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: w.project, kind: SpecialistsKind.name, from: "" });
		const [row] = (await until(things.list, ({ rows }) => rows.length > 0, within("the thing", ctx))).rows;
		const held = await ctx.get(SpecialistsKind.contract, {
			workspace: w.project,
			thing: idOf(SpecialistsKind, row!)!,
		});
		await until(
			withTicks(held, "read")!.specialists,
			(all) => all.filter(({ is }) => is !== null).length === 2,
			within("the files read", ctx),
		);
	});
	pat = await person(w.server, { name: "Pat", in: [w.project], role: "participant" }, context);
	designer = (await chat(w.owner, "designer", "case")).session;
});
after(() => w.close());

it("asks for a person's message, in the asking agent's name, and brings what came of it back", async () => {
	await next(designer, [ask("composer", "tune"), "Asked."]);
	await w.say(designer, "Ask the Composer for a tune");
	const back = await entriesOf(designer, "what came of it", (all) => all.some(({ kind }) => kind === Answer.kind));
	assert.equal(inputAuthor(back.find(({ kind }) => kind === Answer.kind)!)?.kind, "plugin");
	const [to] = await composerChats("tune");
	assert.ok(to, "a new chat about it");
	const there = await entriesOf(to!, "the question", (all) => all.some(({ kind }) => kind === Asked.kind));
	const author = inputAuthor(there.find(({ kind }) => kind === Asked.kind)!);
	assert.deepEqual(author && { kind: author.kind, session: "session" in author && author.session }, {
		kind: "agent",
		session: designer,
	});
});

it("never lets the asked one ask on, nor the asking one once the answer woke it", async () => {
	const loop = (await chat(w.owner, "composer", "loop")).session;
	await next(loop, [ask("designer", "back"), "Tried."]);
	await next(designer, [ask("composer", "loop"), "Asked.", ask("composer", "again"), "Woken."]);
	await w.say(designer, "Ask the Composer about the loop");
	await entriesOf(loop, "its refusal", said("only while you answer a person's own message"));
	await entriesOf(designer, "its own refusal", said("Woken."));
	const all = await entriesOf(designer, "it", () => true);
	assert.ok(said("only while you answer a person's own message")(all.slice(-4)));
	assert.deepEqual(await composerChats("again"), []);
});

it("starts no chat for a Participant, but asks in one they may write in", async () => {
	await next(designer, [ask("composer", "fresh"), "Refused.", ask("composer", "loop"), "Asked."]);
	await w.as(pat, async (ctx) => {
		const feed = withTicks(await ctx.get(AgentConversation, { session: designer, conversation: ROOT_MAIN }), "send")!;
		await feed.submit({ parts: ["Ask about something fresh"], whenBusy: "followUp", requestId: "pat-1" }, ctx);
	});
	await entriesOf(designer, "the refusal", said("needs the role Editor"));
	assert.deepEqual(await composerChats("fresh"), []);
	await w.as(pat, async (ctx) => {
		const feed = withTicks(await ctx.get(AgentConversation, { session: designer, conversation: ROOT_MAIN }), "send")!;
		await feed.submit({ parts: ["Ask about the loop"], whenBusy: "followUp", requestId: "pat-2" }, ctx);
	});
	const [loop] = await composerChats("loop");
	await entriesOf(loop!, "Pat's question", (all) => all.filter(({ kind }) => kind === Asked.kind).length === 2);
});

it("never asks in a Private chat: it starts another one", async () => {
	// What came of Pat's question woke the designer: that run ends first.
	const settled = (all: readonly EntryRecord[]) =>
		all.filter(({ kind }) => kind === Answer.kind).length === 3 && all.at(-1)?.kind === "pi.assistant";
	await entriesOf(designer, "the answer to Pat's question", settled);
	const [loop] = await composerChats("loop");
	await w.as(w.owner, async (ctx) => {
		await withTicks(await ctx.get(Workspace, { workspace: loop! }), "share")!.setPrivate({ private: true }, ctx);
	});
	await next(designer, [ask("composer", "loop"), "Asked past it."]);
	await w.say(designer, "Ask about the loop once more");
	await entriesOf(designer, "its answer", said("Asked past it."));
	let now = await composerChats("loop");
	// The list hears of a new chat a moment later.
	for (const late = Date.now() + 10_000; now.length < 2 && Date.now() < late; now = await composerChats("loop"))
		await new Promise((resolve) => setTimeout(resolve, 100));
	assert.equal(now.length, 2);
	assert.notEqual(now[0], loop);
});

const task = (specialist: string, subject: string) =>
	callAnswer(TASK, { specialist, subject, text: `Work on ${subject}` });

it("has @ultimate give work for a person's message, whose chat may ask one more, and not once the answer woke it", async () => {
	const score = (await chat(w.owner, "composer", "score")).session;
	await next(score, [ask("designer", "cover"), "Scored."]);
	await next(ultimate, [task("composer", "score"), "Given.", task("composer", "later"), "Woken."]);
	await w.say(ultimate, "Have the Composer write a score");
	const there = await entriesOf(score, "the work", (all) => all.some(({ kind }) => kind === Asked.kind));
	const given = there.find(({ kind }) => kind === Asked.kind)!;
	const author = inputAuthor(given);
	assert.deepEqual(author && { kind: author.kind, session: "session" in author && author.session }, {
		kind: "agent",
		session: ultimate,
	});
	assert.deepEqual((given.data as { drawn: AskedData }).drawn.people, [w.owner.person]);
	// One level: the chat asked the designer, which answered it.
	await entriesOf(score, "the designer's answer", (all) => all.some(({ kind }) => kind === Answer.kind));
	await entriesOf(ultimate, "what came of it, and its refusal after", said("Woken."));
	const all = await entriesOf(ultimate, "it", () => true);
	assert.ok(all.some(({ kind }) => kind === Answer.kind));
	assert.ok(said("only while you answer a person's own message")(all.slice(-4)));
	assert.deepEqual(await composerChats("later"), []);
});

const QUESTION = "This rough?";
const card = callAnswer("ask", { text: "Here is a rough.", questions: [{ text: QUESTION, kind: "text" }] });
/** What came back to `session`, oldest first. */
const cameBack = async (session: SessionId, count = 0) =>
	(
		await entriesOf(
			session,
			`${count} answers back`,
			(all) => all.filter(({ kind }) => kind === Answer.kind).length >= count,
		)
	)
		.filter(({ kind }) => kind === Answer.kind)
		.map((entry) => (entry.data as { drawn: AnswerData }).drawn);
/** Has the owner answer the newest card of `session` once there are `count`. */
async function answerCard(session: SessionId, count: number): Promise<void> {
	const found = (entries: readonly EntryRecord[]) =>
		entries
			.flatMap(({ model }) => model ?? [])
			.flatMap((m) => (m.role === "toolResult" && m.toolName === "ask" ? [m.details as { ask: AskId }] : []));
	const { ask } = found(await entriesOf(session, "the card", (now) => found(now).length >= count)).at(-1)!;
	await w.server.host.root(
		async (ctx) => {
			const reply = { answers: [{ question: QUESTION, answer: "Go on" }] };
			const draft = { picks: [{ chosen: [], text: "Go on" }], note: "", current: 0 };
			return (await ctx.get(Ask, { session, ask })).send({ reply, draft, now: true }, ctx);
		},
		context,
		{ principal: w.owner },
	);
}

it("keeps @ultimate's work open while the chat asks people, over two rounds, and brings the final answer alone", async () => {
	const film = (await chat(w.owner, "composer", "film")).session;
	await next(film, [card, card, "The film is in films/one.mp4.", "Unrelated."]);
	const known = (await cameBack(ultimate)).length;
	await next(ultimate, [task("composer", "film"), "Given.", "Waits 1.", "Waits 2.", "Got it."]);
	await w.say(ultimate, "Have the Composer make a film");
	for (const round of [1, 2]) {
		const [asks] = (await cameBack(ultimate, known + round)).slice(known + round - 1);
		assert.equal(asks?.end, "asks");
		await entriesOf(ultimate, "the news read", said(`Waits ${round}.`));
		await answerCard(film, round);
	}
	const [done] = (await cameBack(ultimate, known + 3)).slice(known + 2);
	assert.deepEqual([done?.end, done?.said], ["answered", "The film is in films/one.mp4."]);
	await entriesOf(ultimate, "its answer read", said("Got it."));
	await w.say(film, "Something else entirely");
	await entriesOf(film, "the unrelated answer", said("Unrelated."));
	// The question's job looks every two seconds.
	await new Promise((resolve) => setTimeout(resolve, 3_000));
	assert.equal((await cameBack(ultimate)).length, known + 3);
});

it("brings another specialist's answer back once people there replied", async () => {
	const tune = (await chat(w.owner, "composer", "theme")).session;
	await next(tune, [card, "The theme is in tunes/theme.mid."]);
	const known = (await cameBack(designer)).length;
	await next(designer, [ask("composer", "theme"), "Asked.", "Waits.", "Got the theme."]);
	await w.say(designer, "Ask the Composer for a theme");
	assert.equal((await cameBack(designer, known + 1))[known]?.end, "asks");
	await answerCard(tune, 1);
	const [done] = (await cameBack(designer, known + 2)).slice(known + 1);
	assert.deepEqual([done?.end, done?.said], ["answered", "The theme is in tunes/theme.mid."]);
});

it("keeps the final answer in its chat once that chat became Private while people were asked", async () => {
	const secret = (await chat(w.owner, "composer", "secret")).session;
	await next(secret, [card, "The secret cut is in films/secret.mp4."]);
	const known = (await cameBack(ultimate)).length;
	await next(ultimate, [task("composer", "secret"), "Given.", "Waits.", "Kept."]);
	await w.say(ultimate, "Have the Composer cut the secret film");
	assert.equal((await cameBack(ultimate, known + 1))[known]?.end, "asks");
	await w.as(w.owner, async (ctx) => {
		await withTicks(await ctx.get(Workspace, { workspace: secret }), "share")!.setPrivate({ private: true }, ctx);
	});
	await answerCard(secret, 1);
	const [done] = (await cameBack(ultimate, known + 2)).slice(known + 1);
	assert.deepEqual([done?.end, done?.said, done?.closed], ["answered", "", true]);
	assert.ok(!said("films/secret.mp4")(await entriesOf(ultimate, "it", () => true)));
});

it("ends @ultimate's work with a line once somebody writes in the chat instead of answering the card", async () => {
	const typed = (await chat(w.owner, "composer", "typed")).session;
	await next(typed, [card, "Typed it is.", "Unrelated."]);
	const known = (await cameBack(ultimate)).length;
	await next(ultimate, [task("composer", "typed"), "Given.", "Waits.", "Stays there."]);
	await w.say(ultimate, "Have the Composer make the typed film");
	assert.equal((await cameBack(ultimate, known + 1))[known]?.end, "asks");
	await entriesOf(ultimate, "the news read", said("Waits."));
	await w.say(typed, "The short one, please");
	assert.equal((await cameBack(ultimate, known + 2))[known + 1]?.end, "talked");
	await entriesOf(typed, "its answer", said("Typed it is."));
	await w.say(typed, "Something else entirely");
	await entriesOf(typed, "the unrelated answer", said("Unrelated."));
	// The question's job looked every two seconds, while it waited.
	await new Promise((resolve) => setTimeout(resolve, 3_000));
	assert.equal((await cameBack(ultimate)).length, known + 2);
});
