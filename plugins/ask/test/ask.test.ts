// Who sees a question and its answer, and who may answer it, on a real server with a real worker.
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	isChordError,
	type PiRoamPrincipal,
	type Reference,
	RequestInbox,
	type SessionId,
	until,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { inputMentions } from "@earendil-works/pi-roam/v1/harness";
import { PartyMention } from "@earendil-works/pi-roam/v1/mentions";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { callAnswer, type PagePerson, person, within } from "@earendil-works/pi-roam/v1/testing";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { agentPlugin } from "../../agent/plugin.ts";
import { answered, World } from "../../crew/test/world.ts";
import { AnswerEntry, Ask, type AskId, type AskState, type AskView, ClosedEntry } from "../contract.ts";

const TEXT = "Which greeting?";
const REPLY = { answers: [{ question: TEXT, answer: "Hello" }] };
const DRAFT = { picks: [{ chosen: [0] }], note: "only mine", current: 0 };

let w: World;
let session: SessionId;
let asked: PagePerson;
let reader: PagePerson;
let outsider: PagePerson;

const as = <T>(principal: PiRoamPrincipal, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>) =>
	w.server.host.root(fn, context, { principal });
const held = <T>(
	who: PiRoamPrincipal,
	ask: AskId,
	fn: (ref: Reference<typeof Ask>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
) => as(who, async (ctx) => fn(await ctx.get(Ask, { session, ask }), ctx));
const view = (who: PiRoamPrincipal, ask: AskId, done: (state: AskState) => boolean = () => true): Promise<AskView> =>
	held(who, ask, (ref, ctx) => until(ref.view, ({ state }) => done(state), within("the question", ctx)));
const refused = (doing: Promise<unknown>) => assert.rejects(doing, (error) => isChordError(error, "forbidden"));
const setRole = (who: PagePerson, role: "none" | "participant") =>
	as(w.owner, async (ctx) => {
		const share = withTicks(await ctx.get(Workspace, { workspace: w.project }), "share")!;
		await share.setRole({ party: { kind: "person", person: who.person }, role }, ctx);
	});
/** What stands in the chat: all its entries, as text. */
const words = (entries: readonly EntryRecord[]) => JSON.stringify(entries.map(({ model }) => model));

/** Has the session's agent ask `to`; the question. */
async function ask(to = [asked]): Promise<AskId> {
	const args = {
		text: "It is open.",
		questions: [{ text: TEXT, kind: "choice", options: [{ label: "Hello" }, { label: "Bye" }] }],
	};
	await w.setModel(
		session,
		await w.model([callAnswer("ask", { ...args, to: to.map(({ person }) => person) }), "Understood."]),
	);
	await w.say(session, "Ask");
	const found = (entries: readonly EntryRecord[]) =>
		entries
			.flatMap(({ model }) => model ?? [])
			.flatMap((m) => (m.role === "toolResult" && m.toolName === "ask" ? [m] : []));
	const [result] = found(await w.entries(session, "the question", (now) => found(now).length > 0));
	return (result!.details as { ask: AskId }).ask;
}

beforeEach(async () => {
	w = new World();
	await w.open(undefined, { switches: true });
	session = await w.session();
	const member = (name: string, role: "viewer" | "participant") =>
		person(w.server, { name, in: [w.project], role }, context);
	asked = await member("Ann", "participant");
	reader = await member("Rea", "participant");
	outsider = await person(w.server, { name: "Out", in: [await w.makeProject("Elsewhere")], role: "editor" }, context);
});
afterEach(() => w.close());

describe("a question to one person", () => {
	it("shows with who answered to whoever may read the chat, to nobody else, and reaches one Inbox", async () => {
		const id = await ask();
		const inbox = (who: PagePerson) =>
			as(
				who,
				async (ctx) => (await (await ctx.get(RequestInbox, {})).actionablePage({ limit: 10 }, ctx)).rows.length,
			);
		assert.deepEqual([await inbox(asked), await inbox(reader), await inbox(w.owner)], [1, 0, 0]);
		await held(asked, id, (ref, ctx) => ref.keep({ draft: DRAFT }, ctx));
		for (const who of [asked, reader, w.owner]) {
			const seen = await view(who, id);
			assert.deepEqual([seen.questions[0]!.text, seen.to, seen.mayAnswer], [TEXT, ["Ann"], who === asked]);
			const mine = await held(who, id, async (ref, ctx) => until(ref.mine, () => true, ctx));
			assert.deepEqual(mine?.draft ?? null, who === asked ? DRAFT : null);
		}
		await refused(view(outsider, id));
		// A session of its own doesn't open another one's question.
		const other = await w.session();
		await refused(as(asked, async (ctx) => (await ctx.get(Ask, { session: other, ask: id })).view.value));
		await refused(view({ kind: "worker", session }, id));

		await held(asked, id, (ref, ctx) => ref.send({ reply: REPLY, draft: DRAFT, now: true }, ctx));
		for (const who of [asked, reader, w.owner]) {
			const { state } = await view(who, id, ({ kind }) => kind !== "open");
			assert.ok(state.kind === "answered");
			assert.deepEqual([state.name, state.reply], ["Ann", REPLY]);
		}
		assert.match(words(await w.entries(session, "the answer", answered("Understood."))), /Ann answered: Hello/);
		await refused(view(outsider, id));
		await setRole(reader, "none");
		await refused(view(reader, id));
	});

	it("gives the agent what an answer mentions, and lets nobody else send one", async () => {
		const id = await ask();
		const text = "Ask @Rea first";
		const type = PartyMention.name;
		const mention = { type, subject: { kind: "person", person: reader.person }, label: "Rea", at: 4, end: 8 };
		const send = (who: PagePerson, at = mention.at) => {
			const reply = { ...REPLY, note: text, noteMentions: [{ ...mention, at }] };
			const draft = { ...DRAFT, note: text, noteMentions: [mention] };
			return held(who, id, (ref, ctx) => ref.send({ reply, draft, now: true }, ctx));
		};
		await refused(send(reader));
		await assert.rejects(send(asked, 0), (error) => isChordError(error, "invalid"));
		await send(asked);
		const { state } = await view(reader, id, ({ kind }) => kind === "answered");
		assert.deepEqual(state.kind === "answered" && state.reply.noteMentions, [mention]);
		const entries = await w.entries(session, "the answer", answered("Understood."));
		const given = entries.filter((entry) => words([entry]).includes("Ann answered:"));
		assert.equal(given.length, 1);
		// It is read for the agent, and what it read there stays out of what the page gets.
		const [placed] = inputMentions(given[0]);
		const [, told, read] = given[0]!.model![0]!.content as { text: string }[];
		assert.deepEqual([placed?.blocks, placed?.outcome, read?.text], [1, "expanded", ""]);
		assert.equal(told!.text.slice(placed!.at, placed!.end), "@Rea");
	});

	it("is asked in a project with @ultimate while Ultimate's core is off", async () => {
		await w.ultimate();
		const { value } = await w.server.host.registry(ServerRuntime, context);
		const request = { plugins: [agentPlugin.name], on: false, others: "leave" as const };
		assert.equal((await value.plugins.change({ kind: "switch", request }, context)).kind, "delivered");
		const id = await ask();
		await held(asked, id, (ref, ctx) => ref.send({ reply: REPLY, draft: DRAFT, now: true }, ctx));
		assert.equal((await view(asked, id, ({ kind }) => kind !== "open")).state.kind, "answered");
	});

	it("takes an answer only from who was asked, while they may write there, and once", async () => {
		const id = await ask();
		const send = (who: PagePerson, now: boolean) =>
			held(who, id, (ref, ctx) => ref.send({ reply: REPLY, draft: DRAFT, now }, ctx));
		for (const who of [reader, w.owner]) {
			await refused(send(who, true));
			await refused(held(who, id, (ref, ctx) => ref.dismiss({}, ctx)));
			await refused(held(who, id, (ref, ctx) => ref.keep({ draft: DRAFT }, ctx)));
		}
		// Taken back in time, it reached nobody.
		await send(asked, false);
		await held(asked, id, (ref, ctx) => ref.undo({}, ctx));
		// The right goes while the answer can still be taken back: it doesn't count.
		await send(asked, false);
		await setRole(asked, "none");
		await new Promise((next) => setTimeout(next, 4_000));
		assert.equal((await view(w.owner, id)).state.kind, "open");
		await setRole(asked, "participant");
		await send(asked, false);
		await view(w.owner, id, ({ kind }) => kind === "answered");
		await refused(send(asked, true));
		const entries = await w.entries(session, "the answer", answered("Understood."));
		assert.equal(entries.filter(({ kind }) => kind === AnswerEntry.kind).length, 1);
	});

	it("is closed by a message of who was asked, not by anybody else's", async () => {
		const id = await ask();
		await w.say(session, "What is this?", reader);
		await w.entries(session, "the reader's answer", answered("Understood."));
		assert.equal((await view(asked, id)).state.kind, "open");
		await w.say(session, "Hello, please", asked);
		const { state, mayAnswer } = await view(asked, id, ({ kind }) => kind !== "open");
		assert.deepEqual([state.kind === "talked" && state.name, mayAnswer], ["Ann", true]);
	});

	it("leaves the others their own unsent words once somebody answered, and shows them to nobody else", async () => {
		const id = await ask([asked, reader]);
		const mine = (who: PagePerson) => held(who, id, (ref, ctx) => until(ref.mine, () => true, ctx));
		await held(reader, id, (ref, ctx) => ref.keep({ draft: DRAFT }, ctx));
		await held(asked, id, (ref, ctx) => ref.send({ reply: REPLY, draft: { ...DRAFT, note: "" }, now: true }, ctx));
		await view(reader, id, ({ kind }) => kind === "answered");
		assert.deepEqual([(await mine(reader))?.draft, await mine(asked), await mine(w.owner)], [DRAFT, null, null]);
		await held(w.owner, id, (ref, ctx) => ref.discard({ at: 5 }, ctx));
		assert.deepEqual((await mine(reader))?.draft, DRAFT);
		await held(reader, id, (ref, ctx) => ref.discard({ at: 5 }, ctx));
		const emptied = await held(reader, id, (ref, ctx) => until(ref.mine, (now) => now?.draft?.at === 5, ctx));
		assert.equal(emptied?.draft?.note, "");
	});

	it("says who dismissed it, and starts no run", async () => {
		const id = await ask();
		await held(asked, id, (ref, ctx) => ref.dismiss({}, ctx));
		const { state } = await view(reader, id, ({ kind }) => kind === "dismissed");
		assert.equal(state.kind === "dismissed" && state.name, "Ann");
		const closed = (now: readonly EntryRecord[]) => now.some(({ kind }) => kind === ClosedEntry.kind);
		const entries = await w.entries(session, "the note", closed);
		assert.match(words(entries), /Ann dismissed your question/);
		assert.doesNotMatch(words(entries), /Understood/);
	});
});
