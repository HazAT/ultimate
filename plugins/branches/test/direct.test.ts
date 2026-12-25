// Who may call a branch's own tools directly: a coordinator, and nobody else; and that its helpers may not by a script either.
import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { type SessionId, until, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, within } from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView, EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { StandingKind } from "../../agent/contract.ts";
import { CrewToolsKind } from "../../crew/contract.ts";
import { agentsOf } from "../../shared/agents.ts";
import { World } from "./world.ts";

const SUBMIT = "ultimate__branches__repository__submit";
const TELL = "ultimate__branches__repository__tell";
const CONCLUDE = "ultimate__branches__repository__conclude";
const TEST = "ultimate__crew__tools__test";
// biome-ignore lint/suspicious/noTemplateCurlyInString: what a report may hold.
const REPORT = 'It\'s **"done"**: `${a}` and \\n\n\n```ts\nconst x = `${y}`;\n```\n';
const ALL = [
	callAnswer(SUBMIT, { divergence: "None" }),
	callAnswer(TELL, { text: REPORT }),
	callAnswer(CONCLUDE, { note: REPORT }),
	callAnswer(TEST, { command: "true" }),
];
/** The same calls, each from a script. */
const SCRIPTED = [
	[SUBMIT, { divergence: "None" }],
	[TELL, { text: REPORT }],
	[CONCLUDE, { note: REPORT }],
	[TEST, { command: "true" }],
].map(([name, args]) => callAnswer("codemode", { code: `return await tools.${name}(${JSON.stringify(args)})` }));

const w = new World();
before(() => w.open([]));
after(() => w.close());

/** Has `session`'s agent answer with `answers`: the scripted model counts them over the whole conversation. */
async function say(session: SessionId, answers: string[]): Promise<void> {
	const earlier = (await entriesOf(session)).filter(({ role }) => role === "assistant").length;
	await w.use(session, await w.scripted([...Array<string>(earlier).fill(""), ...answers]));
	await w.say(session, `Go on after ${earlier}`);
}

/** What the calls in `answers` gave `session`. */
async function results(session: SessionId, answers: string[]): Promise<string[]> {
	const before = (await entriesOf(session)).filter(({ role }) => role === "toolResult").length;
	await say(session, [...answers, "That was all."]);
	return (await resultsIn(session)).slice(before);
}

/** What the model has read and said in `conversation`, once `done` holds for its newest message. */
function entriesOf(session: SessionId, conversation = ROOT_MAIN, done: (newest: string) => boolean = () => true) {
	return w.asServer(async (ctx) => {
		const feed = withTicks(await ctx.get(AgentConversation, { session, conversation }), "read")!;
		const newest = (view: unknown) => JSON.stringify((view as ConversationView | null)?.entries.at(-1)?.model ?? "");
		await until(feed.view, (view) => done(newest(view)), within("the last answer", ctx));
		const { items } = await feed.entries({ limit: 100, order: "ascending" }, ctx);
		return (items as EntryRecord[]).flatMap(({ model }) => model ?? []);
	});
}

/** The tool results of `conversation`, once its agent said that this was all. */
const resultsIn = async (session: SessionId, conversation = ROOT_MAIN): Promise<string[]> =>
	(await entriesOf(session, conversation, (newest) => newest.includes("That was all."))).flatMap((message) =>
		message.role === "toolResult" ? [JSON.stringify(message.content)] : [],
	);

const refusedAll = (got: string[]) => {
	assert.equal(got.length, ALL.length);
	for (const each of got) assert.match(each, /not available/);
};

it("a plain session and @ultimate don't call them directly", async () => {
	refusedAll(await results(w.starter, ALL));
	// Branches start on their starter's model.
	await w.use(w.starter, w.model);
	const ultimate = await w.as(w.owner, async (ctx) => {
		const make = withTicks(await ctx.get(Workspace, { workspace: w.project }), "make")!;
		const { thing } = await make.makeThing({ kind: StandingKind.name, name: "@ultimate", input: {} }, ctx);
		const held = await ctx.get(StandingKind.contract, { workspace: w.project, thing: thing as never });
		return (await until(held.session!, (session) => session !== null, within("@ultimate", ctx)))!;
	});
	refusedAll(await results(ultimate, ALL));
});

it("a coordinator calls them directly and from a script, its helpers do neither, and its finished self not directly", async () => {
	const { session } = await w.started();
	await w.answered(session);
	const [submitted, left, ran, again] = await results(session, [
		...ALL.filter((call) => !call.includes(CONCLUDE)),
		callAnswer("codemode", { code: `return await tools.${TELL}({ text: "From a script" })` }),
	]);
	assert.match(submitted!, /nothing to land/);
	assert.match(left!, /left/);
	assert.match(ran!, /run/);
	assert.match(again!, /left/);
	const told = (await w.inputs(w.starter, /From a script/)).join();
	assert.ok(told.includes(JSON.stringify(REPORT.trim()).slice(1, -1).slice(0, 40)), told);

	for (const [name, more] of [
		["helper", { tools: null }],
		["fork", { context: "fork" }],
	] as const) {
		const { session: other } = await w.started(`With a ${name}`, name);
		await w.answered(other);
		// A fork goes on after its starter's first answer.
		const earlier = name === "fork" ? [""] : [];
		const model = await w.scripted([...earlier, ...ALL, ...SCRIPTED, "That was all."]);
		const spawn = `return await tools.pi__subagents__tools__spawn(${JSON.stringify({ name, task: "Try them", model, ...more })})`;
		await results(other, [callAnswer("codemode", { code: spawn })]);
		const conversation = await w.asServer(async (ctx) => {
			const { conversations } = (await agentsOf(other, ctx))!;
			const { rows } = await until(conversations, (list) => list.rows.some((row) => row.name === name), ctx);
			return rows.find((row) => row.name === name)!.conversation;
		});
		const got = (await resultsIn(other, conversation)).slice(-ALL.length * 2);
		assert.equal(got.length, ALL.length * 2);
		for (const each of got) assert.match(each, /not available|not a subagent's|does not exist/, name);
	}

	const { session: over } = await w.started("A third", "start-3");
	await w.answered(over);
	await say(over, [callAnswer(CONCLUDE, { note: REPORT }), "Concluded."]);
	const closed = await w.branch("the cleanup", ({ cleanup }) => cleanup.state === "done", "A third");
	assert.equal(closed.state, "closed");
	await w.archive(over, false);
	refusedAll(await results(over, ALL));
});

it("a tool switched off for the project is gone both ways, and comes back", async () => {
	const { session } = await w.started("Switched", "start-4");
	await w.answered(session);
	const calls = [ALL[3]!, callAnswer("codemode", { code: `return await tools.${TEST}({ command: "true" })` })];
	const thing = await w.as(w.owner, async (ctx) => {
		const make = withTicks(await ctx.get(Workspace, { workspace: w.project }), "make")!;
		return (await make.makeThing({ kind: CrewToolsKind.name, name: "Crew", input: { disabled: ["test"] } }, ctx))
			.thing;
	});
	for (const each of await results(session, calls)) assert.match(each, /not available|is not a function|no tool/i);
	await w.asServer(async (ctx) => (await ctx.get(Things, {})).remove({ thing }, ctx));
	for (const each of await results(session, calls)) assert.match(each, /run/);
});
