// Whose right an agent's automations stand on: after an answer to its question, and once a request was settled, on a real server with a real worker.
import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type SessionId, uuidv7 } from "@earendil-works/pi-roam/v1";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, type PagePerson, person } from "@earendil-works/pi-roam/v1/testing";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { AnswerEntry, Ask, type AskId } from "../../ask/contract.ts";
import { answered, code, resultsOf, World } from "../../crew/test/world.ts";
import { Fired, type FiredData } from "../contract.ts";
import { AutomationsStore } from "../store.ts";

const w = new World();
let ed: PagePerson;
let pat: PagePerson;
before(async () => {
	await w.open();
	const member = (name: string, role: "editor" | "participant") =>
		person(w.server, { name, in: [w.project], role }, context);
	[ed, pat] = [await member("Ed", "editor"), await member("Pat", "participant")];
});
after(() => w.close());

const QUESTION = "Go on?";
const ask = (to: PagePerson) =>
	callAnswer("ask", { text: "It is open.", questions: [{ text: QUESTION, kind: "text" }], to: [to.person] });
const schedule = (verb: string, args: object) =>
	code(`return await tools.ultimate__automations__schedule__${verb}(${JSON.stringify(args)})`);
const BOTH = (): FiredData => ({ automation: "a", name: "Later", text: "x", person: ed.person, also: [pat.person] });
const LATER = { name: "Later", text: "Look again.", every: "1h" };
const script = "console.log(JSON.stringify({ seen: 1, news: [] }))";
const watch = schedule("create", { ...LATER, script, tells: "it grows", news: "agent" });

/** The newest question once there are `count`. */
async function asked(session: SessionId, count: number): Promise<AskId> {
	const found = (entries: readonly EntryRecord[]) =>
		entries
			.flatMap(({ model }) => model ?? [])
			.flatMap((m) => (m.role === "toolResult" && m.toolName === "ask" ? [m.details as { ask: AskId }] : []));
	return found(await w.entries(session, "the question", (now) => found(now).length >= count)).at(-1)!.ask;
}
const answer = (session: SessionId, ask: AskId, who: PagePerson) =>
	w.server.host.root(
		async (ctx) => {
			const reply = { answers: [{ question: QUESTION, answer: "Do it" }] };
			const draft = { picks: [{ chosen: [], text: "Do it" }], note: "", current: 0 };
			return (await ctx.get(Ask, { session, ask })).send({ reply, draft, now: true }, ctx);
		},
		context,
		{ principal: who },
	);
const all = (session: SessionId) =>
	w.asServer(async (ctx) =>
		(await (await ctx.get(AutomationsStore, {})).everywhere({ limit: 100 }, ctx)).filter(
			(row) => row.session === session,
		),
	);

/** What a landing says to a session: a plugin's report. */
const LANDED = { plugin: "ultimate.branches" as never, text: "It landed" };

/** What `call` came to once somebody, an automation or a report began a run and `answers` answered its questions in turn. */
async function ran(
	from: PagePerson | FiredData | typeof LANDED,
	answers: PagePerson[],
	call: string,
	session?: SessionId,
) {
	const at = session ?? (await w.session());
	const entries = await w.entries(at, "it", () => true);
	const [past, known] = ["pi.assistant", AnswerEntry.kind].map(
		(each) => entries.filter(({ kind }) => kind === each).length,
	) as [number, number];
	const end = `Done ${past}.`;
	await w.setModel(at, await w.model([...Array(past).fill("(answered)"), ...answers.map(ask), call, end]));
	if ("kind" in from) await w.say(at, "Look around", from);
	else
		await w.asServer(async (ctx) => {
			const { plugin } = "plugin" in from ? from : { plugin: "ultimate.automations" as never };
			const entry = "plugin" in from ? {} : { entry: { kind: Fired.kind, data: from as never } };
			const control = await ctx.get(SessionControl, { session: at });
			const author = { kind: "plugin", plugin, name: "Plugin" } as const;
			await control.send({ text: "Go on", author, requestId: uuidv7(), whenBusy: "steer", ...entry }, ctx);
		});
	for (const [index, who] of answers.entries()) await answer(at, await asked(at, known + index + 1), who);
	return { session: at, said: resultsOf(await w.entries(at, end, answered(end))).at(-1)! };
}
/** For whom the newest automation of `session` was set, by name. */
const setFor = async (session: SessionId) => {
	const setBy = (await all(session)).toSorted((a, b) => a.madeAt - b.madeAt).at(-1)?.setBy;
	return setBy?.kind === "agent" && [setBy.asker, ...(setBy.also ?? [])].map((each) => each?.name);
};

it("an answer lends nobody's right: the agent does what whoever answered and whoever wrote before both may", async () => {
	for (const [from, answers, names] of [
		[ed, [pat], ["Pat", "Ed"]],
		[pat, [ed], ["Ed", "Pat"]],
		[ed, [pat, ed], ["Ed", "Pat"]],
	] as const) {
		const { session } = await ran(ed, [], schedule("create", LATER));
		const [{ automation } = assert.fail()] = await all(session);
		// Pat may not touch what Ed set.
		for (const verb of ["delete", "run"])
			assert.match(
				(await ran(from, [...answers], schedule(verb, { automation }), session)).said,
				/no automation you may change/,
			);
		// What the agent makes then is for both, and so is what its message has the agent do.
		await ran(from, [...answers], schedule("create", LATER), session);
		assert.deepEqual(await setFor(session), names);
		// It is no more Pat's for that, where Ed answered.
		const mine = schedule("delete", { automation: (await all(session)).at(-1)!.automation });
		if (names[0] === "Ed") assert.match((await ran(pat, [], mine, session)).said, /no automation you may change/);
		const { said } = await ran(BOTH(), [], schedule("delete", { automation }), session);
		assert.match(said, /no automation you may change/);
		// Whoever answers their own agent has all their right.
		await ran(ed, [ed], schedule("delete", { automation }), session);
		assert.equal((await all(session)).length, 1);
	}
});

it("whoever answers after an automation that ran for nobody is whom the agent acts for", async () => {
	const news: FiredData = { automation: "a", name: "Watch", text: "Look", person: null };
	assert.match((await ran(news, [], watch)).said, /only in a run that a person asked for/);
	const { session } = await ran(news, [pat], watch);
	assert.deepEqual(await setFor(session), ["Pat"]);
});

it("a request that a final answer settled lends nothing to what a report wakes later, and still limits it", async () => {
	const { session } = await ran(ed, [], schedule("create", LATER));
	const [{ automation } = assert.fail()] = await all(session);
	assert.match((await ran(LANDED, [], watch, session)).said, /only in a run that a person asked for/);
	// The agent keeps its plain reminders in order by itself, in nobody's name.
	await ran(LANDED, [], schedule("update", { automation, every: "2h" }), session);
	const [moved] = await all(session);
	assert.deepEqual([moved?.schedule, await setFor(session)], [{ kind: "every", ms: 7_200_000 }, [undefined, "Ed"]]);
	// Begun by a report, a run does no more than whoever asked for the work before it may.
	await ran(pat, [], schedule("list", {}), session);
	const { said } = await ran(LANDED, [], schedule("delete", { automation }), session);
	assert.match(said, /no automation you may change/);
	await ran(ed, [], schedule("list", {}), session);
	await ran(LANDED, [], schedule("delete", { automation }), session);
	assert.deepEqual(await all(session), []);
});
