// Who hears of a marked answer, and what becomes of a mark, on a real server with a real worker.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type SessionId, ThingsList, until } from "@earendil-works/pi-roam/v1";
import { AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, type PagePerson, person, thingsStore, within } from "@earendil-works/pi-roam/v1/testing";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { answered, resultsOf, World } from "../../crew/test/world.ts";
import { type Marked, UnreadNow } from "../contract.ts";
import { Marks } from "../own.ts";

const w = new World();
let ultimate: SessionId;
let ann: PagePerson;
let vic: PagePerson;
let out: PagePerson;
before(async () => {
	await w.open();
	ultimate = await w.ultimate();
	ann = await person(w.server, { name: "Ann", in: [w.project], role: "participant" }, context);
	vic = await person(w.server, { name: "Vic", in: [w.project], role: "viewer" }, context);
	out = await person(w.server, { name: "Out", in: [await w.makeProject("Elsewhere")], role: "editor" }, context);
});
after(() => w.close());

/** What `who`'s page hears, once `done` holds for it. */
const heard = (who: PagePerson, done: (now: readonly Marked[]) => boolean = () => true) =>
	w.server.host.root(
		async (ctx) => until((await ctx.get(UnreadNow, {})).marked, done, within("the marked answers", ctx)),
		context,
		{ principal: who },
	);
const reasons = async (who: PagePerson) => (await heard(who)).map(({ reason }) => reason);
const has = (reason: string) => (now: readonly Marked[]) => now.some((each) => each.reason === reason);
const seen = (who: PagePerson, ids: string[]) =>
	w.server.host.root(async (ctx) => (await ctx.get(UnreadNow, {})).seen({ ids }, ctx), context, { principal: who });
/** What @ultimate says, answer by answer: the scripted model counts them over the whole conversation. */
const script: string[] = [];
async function say(...answers: string[]): Promise<void> {
	script.push(...answers);
	await w.setModel(ultimate, await w.model(script));
	await w.say(ultimate, "Go on");
}
/** Has @ultimate mark its answer `words` for `reason`. */
async function mark(reason: string, words: string, to?: PagePerson[]): Promise<readonly EntryRecord[]> {
	const args = { reason, ...(to && { to: to.map((each) => each.person) }) };
	await say(callAnswer("mark_for_people", args), words);
	return w.entries(ultimate, "the answer", answered(words));
}

describe("a marked answer", () => {
	it("is heard of by whoever may write there or was named, by nobody else, and until each has seen it", async () => {
		const entries = await mark("All is live", "Here it is.");
		const [one] = await heard(ann, has("All is live"));
		const answer = entries.find(({ model }) => JSON.stringify(model).includes("Here it is."));
		assert.equal(one?.at, answer?.model?.[0]?.timestamp);
		assert.equal(one?.session, ultimate);
		await heard(w.owner, has("All is live"));
		assert.deepEqual([await reasons(vic), await reasons(out)], [[], []]);
		// Nobody sees it for somebody else.
		await seen(vic, [one!.id]);
		await seen(w.owner, [one!.id]);
		assert.deepEqual(await reasons(w.owner), []);
		assert.deepEqual(await reasons(ann), ["All is live"]);
		await seen(ann, [one!.id]);

		await mark("For Vic", "Only you.", [vic]);
		await heard(vic, has("For Vic"));
		assert.deepEqual([await reasons(ann), await reasons(w.owner), await reasons(out)], [[], [], []]);
	});

	it("is not heard of any more once its reader may not open the chat, nor marked for somebody who can't", async () => {
		await mark("Secret", "Between us.");
		await heard(ann, has("Secret"));
		const store = await thingsStore(w.server.host, context);
		await store.setPrivate({ workspace: ultimate, private: true }, context);
		assert.deepEqual(await heard(ann, (now) => now.length === 0), []);
		const results = resultsOf(await mark("For Ann", "Can't.", [ann]));
		assert.ok(results.some((text) => text.includes("can't read this chat")));
		await store.setPrivate({ workspace: ultimate, private: false }, context);
		assert.deepEqual(
			(await heard(ann, has("Secret"))).map(({ reason }) => reason),
			["Secret"],
		);
	});

	it("is not heard of by whoever may open the session but not read its chat any more", async () => {
		await mark("Not for all", "Read it.");
		await heard(ann, has("Not for all"));
		const store = await thingsStore(w.server.host, context);
		const thing = await w.asServer(async (ctx) => {
			const things = await ctx.get(ThingsList, { workspace: ultimate, kind: AgentKind.name, from: "" });
			return (await until(things.list, ({ rows }) => rows.length > 0, ctx)).rows[0]!.thing;
		});
		const by = { kind: "person", person: w.owner.person } as const;
		const party = { kind: "person", person: ann.person } as const;
		await store.setRole({ workspace: ultimate, thing, party, role: "none", source: by, by }, context);
		assert.deepEqual(await heard(ann, (now) => now.length === 0), []);
		await store.unsetRole({ workspace: ultimate, thing, party }, context);
		await heard(ann, has("Not for all"));
	});

	it("is marked by the session's own agents alone, and heard of by people alone", async () => {
		const other = await w.session();
		const as = (session: SessionId) =>
			w.server.host.root(async (ctx) => (await ctx.get(Marks, { session: ultimate })).state.value, context, {
				principal: { kind: "worker", session },
			});
		await assert.rejects(as(other));
		await assert.rejects(
			w.server.host.root((ctx) => ctx.get(UnreadNow, {}), context, {
				principal: { kind: "worker", session: ultimate },
			}),
		);
	});
});

it("a mark is dropped where the run ends in a question, and replaced by a later one before the answer", async () => {
	const questions = [{ text: "This one?", kind: "confirm" }];
	await say(callAnswer("mark_for_people", { reason: "Dropped" }), callAnswer("ask", { text: "T", questions }));
	await w.entries(ultimate, "the question", (now) => resultsOf(now).some((text) => text.includes("Asked ")));
	// The run ends right after the call; the mark is looked at then.
	await new Promise((next) => setTimeout(next, 1_000));
	await say(
		callAnswer("mark_for_people", { reason: "First" }),
		callAnswer("mark_for_people", { reason: "Second" }),
		"Fine.",
	);
	await heard(w.owner, has("Second"));
	const now = await reasons(w.owner);
	assert.deepEqual([now.includes("Dropped"), now.includes("First")], [false, false]);
});
