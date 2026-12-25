// A goal started from chat, on a real server: in whose name, and every run that may not start one.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, until, uuidv7, withTicks } from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationKey, type InputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation, ROOT_MAIN, SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, type PagePerson } from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView, LiveState } from "@earendil-works/pi-roam/v1/web";
import { answered, appears, code, resultsOf } from "../../crew/test/world.ts";
import { Brought } from "../../threads/contract.ts";
import { News } from "../contract.ts";
import { World } from "./world.ts";

const START = { text: "Ship the shop", criteria: ["It runs"], handsOff: true };
const start = (more: object = {}) =>
	code(`return await tools.ultimate__goals__goals__start(${JSON.stringify({ ...START, ...more })})`);

let w: World;
let pat: PagePerson;
/** A call that runs until `open()`, and is under way once `waits()` is. */
const gate = (name = "gate") => {
	const [ready, go] = [join(w.folder, `${name}-ready`), join(w.folder, `${name}-go`)];
	return {
		call: callAnswer("bash", { command: `touch ${ready}; until [ -e ${go} ]; do sleep 0.05; done` }),
		waits: () => appears(ready),
		open: () => writeFile(go, ""),
	};
};
/** The answers from here on: the test's first is the greeting's. */
const next = (...script: string[]) => w.answers(["(the greeting's)", ...script]);
const say = (who: PagePerson, text: string) => w.say(w.ultimateSession, text, who);
const ends = (text: string, conversation?: ConversationKey) =>
	w.entries(w.ultimateSession, `the answer ${text}`, answered(text), conversation);
const plugin = (name: string) => ({ kind: "plugin", plugin: name as never, name }) as const;
/** Server code's input, as `kind`'s own entry if given. */
const send = (author: InputAuthor, kind?: string) =>
	w.asServer(async (ctx) => {
		const entry = kind === undefined ? {} : { entry: { kind, data: {} } };
		const input = { text: "Make it a goal: Ship the shop", author, requestId: uuidv7(), ...entry };
		await (await ctx.get(SessionControl, { session: w.ultimateSession })).send({ ...input, whenBusy: "steer" }, ctx);
	});
const stop = () =>
	w.asServer(async (ctx) => (await ctx.get(SessionControl, { session: w.ultimateSession })).stop({}, ctx));
/** Until the newest run failed. */
const fails = () =>
	w.asServer(async (ctx) => {
		const feed = await ctx.get(AgentConversation, { session: w.ultimateSession, conversation: ROOT_MAIN });
		const live = (view: unknown) => (view as ConversationView | null)?.docs["pi.live"] as LiveState | undefined;
		await until(
			withTicks(feed, "read")!.view,
			(view) => !["aborted", undefined].includes(live(view)?.runFailure?.reason),
			ctx,
		);
	});
const goals = async () => (await w.board(w.owner))!.goals;
/** The newest call was refused for `why`, told to propose, and nothing started. */
const refused = async (why: RegExp, conversation?: ConversationKey, end = "Refused.") => {
	const last = resultsOf(await ends(end, conversation)).at(-1)!;
	assert.match(last, why);
	assert.deepEqual(await goals(), []);
	return last;
};

beforeEach(async () => {
	w = new World();
	await w.open();
	pat = await w.member("Pat", "participant");
});
afterEach(() => w.close());

describe("a chat message starts a goal", () => {
	it("in the name of the Participant who wrote it, in their words, hands-off, told to nobody twice", async () => {
		await next(start(), "On it.");
		await say(pat, "Make this a goal while I'm away:\nShip  the\nshop. Thanks!");
		await ends("On it.");
		const sections = await w.sections(w.ultimateSession);
		assert.match(sections.get("goal") ?? "", /started by Pat: Ship the shop[\s\S]*Hands-off: Pat is away/);
		const [goal] = await goals();
		assert.deepEqual([goal!.by.person, goal!.proposed, goal!.handsOff?.person], [pat.person, false, pat.person]);
		await w.reminder(goal!.goal, (now) => now !== null);
		const entries = await ends("On it.");
		assert.equal(entries.filter(({ kind }) => kind === News.kind).length, 0);
		// It is Pat's as if they had pressed.
		await w.press(pat, goal!.goal, { kind: "end" });
		await w.reminder(goal!.goal, (now) => now === null);
	});

	it("says when the words are @ultimate's; one message starts one goal, and somebody's press none", async () => {
		const words = { text: "A shop that sells", handsOff: false };
		await next(start(words), start(words), start({ text: "Another" }), "One.", start(), "Two.");
		await say(pat, "Make the shop thing a goal");
		const [once, again, another] = resultsOf(await ends("One."));
		assert.equal(again, once!.replace(/Wall time [\d.]+/, /Wall time [\d.]+/.exec(again!)![0]));
		assert.match(another!, /already started a goal/);
		const [goal, ...others] = await goals();
		assert.deepEqual([goal!.text, goal!.proposed, goal!.handsOff, others], [words.text, true, null, []]);
		await w.press(w.owner, goal!.goal, { kind: "end" });
		// The end's message is the owner's press, not something they wrote.
		assert.match(resultsOf(await ends("Two.")).at(-1)!, /not only a person's messages/);
		assert.equal((await goals()).length, 1);
	});

	it("with a second message of the same person in the run, and over a restart between message and call", async () => {
		const wait = gate();
		await next(wait.call, start(), "On it.");
		await say(pat, "Ship the shop: make it a goal");
		await wait.waits();
		await say(pat, "And go on without me");
		w.server = await w.server.restart(context);
		await wait.open();
		await w.goal(({ by }) => by.person === pat.person);
		await ends("On it.");
		assert.equal((await goals()).length, 1);
	});
});

describe("refused, and told to propose", () => {
	it("two people in one run, whoever wrote last", async () => {
		const wait = gate();
		await next(wait.call, start(), "Refused.");
		await say(w.owner, "Look around");
		await wait.waits();
		await say(pat, "Make it a goal: Ship the shop");
		await wait.open();
		assert.match(await refused(/more than one person wrote/), /propose/);
	});

	it("a person who lost their role since they wrote", async () => {
		const wait = gate();
		await next(wait.call, start(), "Refused.");
		await say(pat, "Make it a goal: Ship the shop");
		await wait.waits();
		await w.setRole(pat, "viewer");
		await wait.open();
		await refused(/may not write to @ultimate/);
	});

	it("whatever isn't a message a person typed here, also in a person's name or beside one", async () => {
		const person = { kind: "person", person: pat.person, name: "Pat" } as const;
		const conversation = conversationKey(7 as never);
		const inputs: [InputAuthor, string?][] = [
			[plugin("ultimate.automations")],
			[plugin("ultimate.branches")],
			[{ kind: "agent", session: await w.session(), name: "Work" }],
			[{ kind: "subagent", conversation, name: "helper", outcome: "answered" }],
			[{ kind: "conversation", conversation, name: "helper" }],
			[person, Brought.kind],
			[person, News.kind],
		];
		await next(...inputs.flatMap((_, at) => [start(), `Refused ${at}.`]), gate().call, start(), "Refused last.");
		for (const [at, [author, kind]] of inputs.entries()) {
			await send(author, kind);
			await refused(/not only a person's messages/, undefined, `Refused ${at}.`);
		}
		const wait = gate();
		await say(pat, "Make it a goal: Ship the shop");
		await wait.waits();
		await send(plugin("ultimate.branches"));
		await wait.open();
		await refused(/not only a person's messages/, undefined, "Refused last.");
	});

	it("a message that a stopped or failed run left unanswered, by whoever goes on; its own writer may", async () => {
		const [first, third] = [gate("first"), gate("third")];
		const script = [first.call, start(), "Refused one.", start(), "Refused two.", third.call, start(), "On it."];
		await next(...script);
		await send(plugin("ultimate.automations"));
		await first.waits();
		await stop();
		await say(pat, "Go on");
		await refused(/not only a person's messages/, undefined, "Refused one.");

		// A call whose arguments are no JSON: the provider throws.
		await w.answers([`${callAnswer("bash", {})}{`]);
		await say(w.owner, "Make it a goal, hands-off: Ship the shop");
		await fails();
		await next(...script);
		await say(pat, "Go on");
		await refused(/more than one person wrote/, undefined, "Refused two.");

		await say(pat, "Make it a goal: Ship the shop");
		await third.waits();
		await stop();
		await say(pat, "Go on");
		await ends("On it.");
		const [goal] = await goals();
		assert.deepEqual([goal!.by.person, goal!.proposed], [pat.person, false]);
	});

	it("a message that brings along what people said to each other", async () => {
		await next(start(), "Refused.");
		await (await w.server.client(w.owner, context)).root(async (ctx) => {
			const feed = await ctx.get(AgentConversation, { session: w.ultimateSession, conversation: ROOT_MAIN });
			const said = { parts: ["We need a goal"], requestId: uuidv7() };
			await withTicks(feed, "send")!.submit({ ...said, whenBusy: "steer", to: "people" }, ctx);
		}, context);
		await say(pat, "Do what we said");
		await refused(/what people here said to each other/);
	});

	it("a thread, a subagent, and a call that is no tool call of this run", async () => {
		// A thread takes the model its main conversation answered with last.
		await next("Seen.", start(), "Refused.");
		await say(w.owner, "Hello");
		await ends("Seen.");
		const thread = await w.thread();
		await w.sayIn(thread, "Make it a goal: Ship the shop");
		await refused(/only @ultimate's main conversation/, thread);

		// The subagent forks the main conversation, so it runs the same code: it can't spawn, and starts instead.
		const script = `try { return await tools.pi__subagents__tools__spawn({ name: "fork", task: "Go.", context: "fork", once: true }); }
			catch { return await tools.ultimate__goals__goals__start(${JSON.stringify(START)}); }`;
		await next("(seen)", "Seen too.", code(script), "Refused.");
		await say(w.owner, "Hello again");
		await ends("Seen too.");
		await say(w.owner, "Make it a goal: Ship the shop");
		const spawned = JSON.stringify(await ends("Refused."));
		const fork = /"subject":\{"conversation":"(\d+)"/.exec(spawned)![1] as ConversationKey;
		await refused(/ultimate__goals__goals__start/, fork);

		const other = await w.session();
		for (const [who, why] of [
			[w.ultimateSession, /only @ultimate's main conversation/],
			[other, /only @ultimate, the project's standing session/],
		] as const)
			await assert.rejects(
				w.held(who, async (held, ctx) => withTicks(held, "work")!.startAsked({ ...START, task: 1 }, ctx)),
				why,
			);
	});
});
