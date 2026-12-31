// A person's words passed on from one @ultimate to another, on a real server: only the words of a run that answers one person
// alone go, once to each place, never from a Private chat or to readers who may not read where they were said; there they
// count for what that person may do, for a day, and never for what needs their own typed words.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	type SessionId,
	until,
	uuidv7,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { drawnInput, type InputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, ROOT_MAIN, SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, type PagePerson, person, within } from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView, EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { GlobalKind, type PassedData, PassedEntry, StandingKind } from "../../agent/contract.ts";
import { Ask, type AskId } from "../../ask/contract.ts";
import { answered, code, resultsOf, World } from "./world.ts";

const w = new World();
let pi: WorkspaceId;
let garden: WorkspaceId;
let global: SessionId;
let shop: SessionId;
let gardens: SessionId;
let runs = 0;
const tried = (call: string) =>
	`await (async () => { try { return JSON.stringify(await ${call}) ?? "done"; } catch (error) { return "refused: " + error.message; } })()`;
const pass = (to: SessionId, note = "", steer = false) =>
	tried(`tools.ultimate__crew__tools__pass_on(${JSON.stringify({ to, note, steer })})`);
const read = (session: SessionId) =>
	tried(`tools.pi__agent_to_agent__messages__answer({ session: "${session}", entries: 5 })`);
const remove = (workspace: WorkspaceId) => tried(`tools.pi__things__workspace__remove({ workspace: "${workspace}" })`);

const placeOf = (session: SessionId) => (session === global ? pi : session === gardens ? garden : w.project);
const answersIn = async (session: SessionId) =>
	(await w.entries(session, "it", () => true)).filter(({ kind }) => kind === "pi.assistant").length;

/** Has the next run of `session` make `calls` in one script; answers what tells its end. */
async function next(session: SessionId, calls: string[]): Promise<string> {
	const end = `Done ${++runs}.`;
	const before = Array.from({ length: await answersIn(session) }, () => "(answered)");
	const script = [...before, code(`return [${calls.join(", ")}].join("\\n---\\n")`), end];
	await w.setModel(session, await w.model(script, placeOf(session)));
	return end;
}
/** What each call of the run that says `end` came to. */
async function came(session: SessionId, end: string): Promise<string[]> {
	const entries = await w.entries(session, end, answered(end));
	const at = entries.findIndex((entry) => answered(end)([entry]));
	const text = (JSON.parse(resultsOf(entries.slice(at - 1, at)).at(-1)!) as { text: string }[]).map((p) => p.text);
	const said = text.join("");
	const from = said.indexOf("Output:\n");
	return from < 0 ? [`refused: ${said}`] : said.slice(from + "Output:\n".length).split("\n---\n");
}
async function asked(who: PagePerson, session: SessionId, words: string, ...calls: string[]): Promise<string[]> {
	const end = await next(session, calls);
	await w.say(session, words, who);
	return came(session, end);
}
/** What was passed to `session` so far. */
const passedTo = async (session: SessionId, count: number) =>
	(
		await w.entries(
			session,
			`${count} passed`,
			(all) => all.filter(({ kind }) => kind === PassedEntry.kind).length >= count,
		)
	)
		.filter(({ kind }) => kind === PassedEntry.kind)
		.map((entry) => drawnInput(entry)!.data as PassedData);

/** Server code's input to `session`. */
const input = (session: SessionId, author: InputAuthor, entry?: { kind: string; data: never }) =>
	w.asServer(async (ctx) => {
		const control = await ctx.get(SessionControl, { session });
		await control.send(
			{ text: "Look", author, requestId: uuidv7(), whenBusy: "steer", ...(entry && { entry }) },
			ctx,
		);
	});
const setRole = (who: PagePerson, workspace: WorkspaceId, role: "viewer" | "none") =>
	w.asOwner(async (ctx) => {
		const share = withTicks(await ctx.get(Workspace, { workspace }), "share")!;
		await share.setRole({ party: { kind: "person", person: who.person }, role }, ctx);
	});
const setPrivate = (workspace: WorkspaceId, isPrivate: boolean) =>
	w.asOwner(async (ctx) => {
		await withTicks(await ctx.get(Workspace, { workspace }), "share")!.setPrivate({ private: isPrivate }, ctx);
	});
const makeUltimate = (workspace: WorkspaceId, Kind: typeof StandingKind | typeof GlobalKind, name: string) =>
	w.asOwner(async (ctx) => {
		const make = withTicks(await ctx.get(Workspace, { workspace }), "make")!;
		const { thing } = await make.makeThing({ kind: Kind.name, name, input: {} }, ctx);
		const ref = await ctx.get(Kind.contract, { workspace, thing: thing as never });
		return (await until(ref.session!, (session) => session !== null, within(name, ctx)))!;
	});

before(async () => {
	await w.open();
	pi = await w.asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));
	global = await makeUltimate(pi, GlobalKind, "Ultimate");
	shop = await w.ultimate();
	garden = await w.makeProject("Garden");
	gardens = await makeUltimate(garden, StandingKind, "@ultimate");
});
after(() => w.close());

it("passes the words of a person's own message once, and there they count for what that person may do", async () => {
	const work = await w.session();
	// Before: another project's agent speaks for nobody.
	const nobody = await next(gardens, [read(work)]);
	await input(gardens, { kind: "agent", session: shop, name: "@ultimate" });
	assert.match((await came(gardens, nobody))[0]!, /^refused: .*another project/);
	const there = await next(gardens, [read(work), pass(shop)]);
	const [first, again] = await asked(w.owner, shop, "Please water the plants", pass(gardens, "Daily"), pass(gardens));
	assert.match(first!, /"again":false/);
	assert.match(first!, /"project":"Garden"/);
	assert.match(again!, /"again":true/);
	const [passed] = await passedTo(gardens, 1);
	assert.equal(passed!.said, "Please water the plants");
	assert.equal(passed!.person, w.owner.person);
	assert.equal(passed!.from, shop);
	assert.equal(passed!.note, "Daily");
	const [reached, back] = await came(gardens, there);
	assert.match(reached!, /"answers":/);
	assert.match(back!, /^refused: .*said it in that project/);
	assert.equal((await passedTo(gardens, 1)).length, 1);
});

it("passes nothing for a run that answers an agent, nor from a Private chat or to readers who may not read it", async () => {
	const nobody = await next(shop, [pass(gardens)]);
	await input(shop, { kind: "agent", session: gardens, name: "@ultimate" });
	assert.match((await came(shop, nobody))[0]!, /^refused: .*only the words of one person/);
	await setPrivate(shop, true);
	assert.match((await asked(w.owner, shop, "Go", pass(gardens)))[0]!, /^refused: .*Private chat/);
	await setPrivate(shop, false);
	const rita = await person(w.server, { name: "Rita", in: [garden], role: "viewer" }, context);
	assert.match((await asked(w.owner, shop, "Go", pass(gardens)))[0]!, /^refused: .*may not read the one/);
	await setRole(rita, garden, "none");
});

it("passes an owner's own words from Ultimate's chat, which is Private for owners, to readers who can't read it", async () => {
	const rita = await person(w.server, { name: "Rita", in: [garden], role: "viewer" }, context);
	const [passed] = await asked(w.owner, global, "Tell Garden: short answers", pass(gardens));
	assert.match(passed!, /"again":false/);
	const data = (await passedTo(gardens, 2)).find(({ from }) => from === global)!;
	assert.equal(data.said, "Tell Garden: short answers");
	await setRole(rita, garden, "none");
});

it("goes on through Ultimate with its origin, and opens there nothing that needs an owner's own words", async () => {
	const work = await w.session(["Seen."], garden);
	const kept = await w.makeProject("Kept");
	const seen = await next(gardens, []);
	const above = await next(global, [
		tried(`tools.pi__agent_to_agent__messages__send({ session: "${work}", message: "Hi" })`),
		remove(kept),
		pass(gardens),
		pass(shop),
	]);
	const [toGlobal] = await asked(w.owner, shop, "Ask Garden to mow", pass(global));
	assert.match(toGlobal!, /"again":false/);
	const [sent, removed, onward, home] = await came(global, above);
	assert.match(sent!, /^\{"as":/);
	assert.match(removed!, /^refused: .*needs the owner's yes/);
	assert.match(onward!, /"again":false/);
	assert.match(home!, /^refused: .*said it in that project/);
	const passed = (await passedTo(gardens, 3)).at(-1)!;
	assert.equal(passed.said, "Ask Garden to mow");
	assert.equal(passed.from, shop);
	await w.entries(gardens, seen, answered(seen));
});

it("counts no words passed on that are older than a day, nor those of somebody who may not write there", async () => {
	const work = await w.session();
	const pat = await person(w.server, { name: "Pat", in: [w.project], role: "participant" }, context);
	const old = {
		person: w.owner.person,
		name: "",
		said: "Go",
		question: "",
		from: shop,
		entry: 1,
		project: "Shop",
		to: gardens,
		by: shop,
		note: "",
	};
	for (const data of [
		{ ...old, at: Date.now() - 25 * 3_600_000 },
		{ ...old, person: pat.person, at: Date.now() },
	]) {
		const end = await next(gardens, [read(work)]);
		await input(
			gardens,
			{ kind: "agent", session: shop, name: "@ultimate" },
			{ kind: PassedEntry.kind, data: data as never },
		);
		assert.match((await came(gardens, end))[0]!, /^refused: .*older than a day, or whoever said them/);
	}
	// Nor may such a person have their words passed there.
	assert.match((await asked(pat, shop, "Go", pass(gardens)))[0]!, /^refused: .*may not write in that chat/);
});

const QUESTION = "Go on?";
/** The newest card's question once there are `count`. */
async function card(session: SessionId, count: number): Promise<AskId> {
	const found = (entries: readonly EntryRecord[]) =>
		entries
			.flatMap(({ model }) => model ?? [])
			.flatMap((m) => (m.role === "toolResult" && m.toolName === "ask" ? [m.details as { ask: AskId }] : []));
	return found(await w.entries(session, "the card", (now) => found(now).length >= count)).at(-1)!.ask;
}
/** A card's one question: typed, or a choice of the agent's options. */
const TYPED = { text: QUESTION, kind: "text" };
const CHOICE = { text: QUESTION, kind: "choice", options: [{ label: "Water them" }, { label: "Leave them" }] };
const answerCard = (session: SessionId, ask: AskId, who: PagePerson, chosen = false) =>
	w.server.host.root(
		async (ctx) => {
			const reply = { answers: [{ question: QUESTION, answer: "Water them" }] };
			const pick = chosen ? { chosen: [0] } : { chosen: [], text: "Water them" };
			const draft = { picks: [pick], note: "", current: 0 };
			return (await ctx.get(Ask, { session, ask })).send({ reply, draft, now: true }, ctx);
		},
		context,
		{ principal: who },
	);
const cards = async (session: SessionId) =>
	(await w.entries(session, "it", () => true))
		.flatMap(({ model }) => model ?? [])
		.filter((m) => m.role === "toolResult" && m.toolName === "ask").length;
/** `wake` (a report from another session's agent) wakes `session`, whose run ends with a card to the owner; then `steps` run. */
async function afterCard(
	steps: string[],
	session = shop,
	wake = () => input(session, { kind: "agent", session: gardens, name: "@ultimate" }),
	question: typeof TYPED | typeof CHOICE = TYPED,
): Promise<{ end: string; ask: AskId }> {
	const end = `Done ${++runs}.`;
	const before = Array.from({ length: await answersIn(session) }, () => "(answered)");
	const known = await cards(session);
	const ask = callAnswer("ask", { text: "Shall I?", questions: [question] });
	await w.setModel(session, await w.model([...before, ask, ...steps, end], placeOf(session)));
	await wake();
	return { end, ask: await card(session, known + 1) };
}
/** The card answer passed on to `gardens` from `from`. */
async function answerFrom(from: SessionId): Promise<PassedData> {
	const answers = (entries: readonly EntryRecord[]) =>
		entries
			.filter(({ kind }) => kind === PassedEntry.kind)
			.map((entry) => drawnInput(entry)!.data as PassedData)
			.filter((data) => data.from === from && data.said === "Water them");
	return answers(await w.entries(gardens, "the answer passed on", (all) => answers(all).length > 0)).at(-1)!;
}

it("a card that ended the run answered the report before it: its answer alone is passed on, with its question", async () => {
	const { end, ask } = await afterCard([code(`return ${pass(gardens)}`)]);
	await answerCard(shop, ask, w.owner);
	const [passed] = await came(shop, end);
	assert.match(passed!, /"again":false/);
	const data = await answerFrom(shop);
	assert.equal(data.person, w.owner.person);
	assert.equal(data.question, QUESTION);
});

it("passes no owner's card answer from Ultimate's chat, typed or chosen: its options are the agent's words for owners", async () => {
	for (const [question, chosen] of [
		[TYPED, false],
		[CHOICE, true],
	] as const) {
		const { end, ask } = await afterCard(
			[code(`return ${pass(gardens)}`)],
			global,
			() => w.say(global, "Ask me about Garden", w.owner),
			question,
		);
		await answerCard(global, ask, w.owner, chosen);
		assert.match((await came(global, end))[0]!, /^refused: .*card answer in Ultimate's own chat.*in a message/);
	}
});

it("passes nothing where another agent or a second person wrote after the card, in the run its answer joins", async () => {
	const rita = await person(w.server, { name: "Rita", in: [w.project], role: "participant" }, context);
	const others: [string, (go: string) => Promise<void>][] = [
		["agent", () => input(shop, { kind: "agent", session: gardens, name: "@ultimate" })],
		["person", (words) => w.say(shop, words, rita)],
	];
	for (const [who, write] of others) {
		const free = join(w.folder, `free-${who}`);
		// The run that the other's words wake waits until the answer was sent, so that it joins that run.
		const wait = `tools.bash({ command: ${JSON.stringify(`for i in $(seq 500); do [ -e ${free} ] && break; sleep 0.05; done`)} })`;
		const { end, ask } = await afterCard([code(`return await ${wait}`), code(`return ${pass(gardens)}`)]);
		await write("Also look at the roses");
		await answerCard(shop, ask, w.owner);
		writeFileSync(free, "");
		const [refused] = await came(shop, end);
		assert.match(
			refused!,
			who === "agent" ? /^refused: .*not only a person's messages/ : /^refused: .*more than one person/,
		);
	}
});

it("passes nothing where the run answers words said in more than one chat, in either order", async () => {
	const waitFor = (name: string) => {
		const free = join(w.folder, name);
		const wait = `tools.bash({ command: ${JSON.stringify(`for i in $(seq 500); do [ -e ${free} ] && break; sleep 0.05; done`)} })`;
		return { free, wait: code(`return await ${wait}`) };
	};
	// pass_on answers once the words are kept and a job brings them: the waiting run is freed only once they are there,
	// placed or still queued for it, else it may end before they join it.
	const arrived = (session: SessionId, said: string) =>
		w.asServer(async (ctx) => {
			const feed = withTicks(await ctx.get(AgentConversation, { session, conversation: ROOT_MAIN }), "read")!;
			const there = (view: ConversationView | null) =>
				[...(view?.entries ?? []), ...((view?.docs["pi.inbox"]?.items as unknown[] | undefined) ?? [])].some(
					(each) => JSON.stringify(each).includes(PassedEntry.kind) && JSON.stringify(each).includes(said),
				);
			await until(feed.view, (view) => there(view as ConversationView | null), within(`"${said}" passed`, ctx));
		});
	// An owner's own message in a project, then words they said in Ultimate's chat, passed on into the run it woke.
	const local = waitFor("free-local");
	const end = `Done ${++runs}.`;
	const before = Array.from({ length: await answersIn(shop) }, () => "(answered)");
	await w.setModel(shop, await w.model([...before, local.wait, code(`return ${pass(gardens)}`), end], w.project));
	await w.say(shop, "Mow the lawn", w.owner);
	assert.match(
		(await asked(w.owner, global, "Tell the shop: trim the hedge", pass(shop, "", true)))[0]!,
		/"again":false/,
	);
	await arrived(shop, "Tell the shop: trim the hedge");
	writeFileSync(local.free, "");
	assert.match((await came(shop, end))[0]!, /^refused: .*more than one chat/);
	// An owner's card answer in Ultimate's chat, with a question for owners, and words passed on from a project.
	const above = waitFor("free-above");
	const card = await afterCard([above.wait, code(`return ${pass(gardens)}`)], global, () =>
		w.say(global, "Ask me about the hedge", w.owner),
	);
	assert.match((await asked(w.owner, shop, "Ask Garden to rake", pass(global)))[0]!, /"again":false/);
	await arrived(global, "Ask Garden to rake");
	await answerCard(global, card.ask, w.owner);
	writeFileSync(above.free, "");
	assert.match((await came(global, card.end))[0]!, /^refused: .*more than one chat/);
});
