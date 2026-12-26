// Automations that look with a script: who may set, see and run one, that what was seen and its news are kept together, and
// that news carries nobody's right.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import type { PagePerson } from "@earendil-works/pi-roam/v1/testing";
import type { AutomationId, NewsTo, Run, Schedule } from "../contract.ts";
import { AutomationsStore } from "../store.ts";
import { World } from "./world.ts";

const MINUTE = 60_000;
const EVERY: Schedule = { kind: "every", ms: MINUTE };

let w: World;
/** What the scripts look at: a number, or something that isn't one. */
let site: string;
beforeEach(async () => {
	w = new World();
	await w.open();
	w.stopClock();
	site = join(w.folder, "site");
	writeFileSync(site, "1");
});
afterEach(() => w.close());

/** News for each number passed since the last look. */
const script = () => `import { readFileSync } from "node:fs";
const { seen } = JSON.parse(await new Response(process.stdin).text());
const now = Number(readFileSync(${JSON.stringify(site)}, "utf8"));
if (Number.isNaN(now)) throw new Error("no number there");
const news = seen === null ? [] : Array.from({ length: now - seen.at }, (_, i) => ({ title: "Now " + (seen.at + i + 1), url: "javascript:alert(1)" }));
console.log(JSON.stringify({ seen: { at: now }, news }));`;
const look = (question: string | null = null, to: NewsTo = "agent") => ({
	script: script(),
	rule: "the number grows",
	question,
	to,
	signIn: null,
});

const make = (asker?: PagePerson, more: { question?: string; to?: NewsTo } = {}) =>
	w.list(w.session, (list, ctx) =>
		list.create(
			{
				session: w.session,
				name: "Watch",
				text: "Tell people the number.",
				schedule: EVERY,
				call: String(Math.random()),
				look: look(more.question ?? null, more.to),
				...(asker === undefined ? {} : { asker: asker.person }),
			},
			ctx,
		),
	);
const runsOf = (automation: AutomationId) =>
	w.asServer(async (ctx) => (await (await ctx.get(AutomationsStore, {})).runs({ automation }, ctx)).runs);
/** The runs once `done` holds of them. */
async function until(automation: AutomationId, done: (runs: readonly Run[]) => boolean): Promise<readonly Run[]> {
	for (let tries = 0; tries < 300; tries++) {
		const runs = await runsOf(automation);
		if (done(runs)) return runs;
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	return assert.fail(`the runs stayed ${JSON.stringify(await runsOf(automation))}`);
}

it("wakes its session for news alone, once, in nobody's name", async () => {
	const { automation } = await make(w.owner);
	await until(automation, ([one]) => one?.outcome === "nothing");
	await w.pass(MINUTE);
	await until(automation, ([one]) => one?.times.length === 2);
	writeFileSync(site, "3");
	await w.pass(MINUTE);
	const [found, quiet] = await until(automation, ([one]) => one?.sentAt != null);
	assert.deepEqual(
		[found?.outcome, found?.news.map(({ title, url }) => [title, url]), quiet?.times.length],
		// An address that is no page is left out.
		[
			"passed",
			[
				["Now 2", ""],
				["Now 3", ""],
			],
			2,
		],
	);
	const [message, ...others] = await w.firedData(1);
	assert.deepEqual([others, message?.person, message?.news?.items.length], [[], null, 2]);
	await w.pass(MINUTE);
	await until(automation, ([one]) => one?.outcome === "nothing");
	assert.equal((await w.fired(1)).length, 1);
});

it("keeps what it had seen when a look fails, and brings the news with the next", async () => {
	const { automation } = await make(w.owner);
	await until(automation, ([one]) => one?.outcome === "nothing");
	writeFileSync(site, "none");
	await w.pass(MINUTE);
	const [failed] = await until(automation, ([one]) => one?.outcome === "failed");
	assert.match(failed!.line, /no number there/);
	writeFileSync(site, "2");
	await w.pass(MINUTE);
	const [found] = await until(automation, ([one]) => one?.outcome === "passed");
	assert.deepEqual(
		found?.news.map(({ title }) => title),
		["Now 2"],
	);
});

it("lets news through that no model could judge, and says so", async () => {
	const { automation } = await make(w.owner, { question: "Is it more than five?" });
	await until(automation, ([one]) => one?.outcome === "nothing");
	writeFileSync(site, "2");
	await w.pass(MINUTE);
	assert.equal((await until(automation, ([one]) => one?.outcome === "judging"))[0]?.sentAt, null);
	// No model is set here: it is asked twice.
	const [found] = await until(automation, ([one]) => one?.sentAt != null);
	assert.equal(found?.outcome, "passed");
	assert.notEqual(found?.line, "");
});

it("sends nothing a pause called off, though it was resumed before the model answered", async () => {
	const { automation } = await make(w.owner, { question: "Is it more than five?" });
	await until(automation, ([one]) => one?.outcome === "nothing");
	writeFileSync(site, "2");
	await w.pass(MINUTE);
	await until(automation, ([one]) => one?.outcome === "judging");
	await w.list(w.owner, (list, ctx) => list.pause({ automation }, ctx));
	await w.list(w.owner, (list, ctx) => list.resume({ automation }, ctx));
	assert.equal((await until(automation, ([one]) => one?.outcome === "passed"))[0]?.sentAt, null);
	writeFileSync(site, "3");
	await w.pass(MINUTE);
	await until(automation, ([one]) => one?.sentAt != null);
	assert.deepEqual(
		(await w.firedData(1)).map(({ news }) => news?.items.map(({ title }) => title)),
		[["Now 3"]],
	);
});

it("only an agent that a person asked sets, changes or resumes a script", async () => {
	const ed = await w.person("Ed", "editor");
	const refused = /only an agent that runs commands there/;
	await assert.rejects(make(), refused);
	await assert.rejects(
		w.list(ed, (list, ctx) =>
			list.create({ session: w.session, name: "x", text: "x", schedule: EVERY, call: "1", look: look() }, ctx),
		),
		refused,
	);
	const { automation } = await make(w.owner);
	const attempts = [
		{ look: { ...look(), script: "1" } },
		{ look: { ...look(), script: "1" }, asker: undefined },
		{ name: "Other" },
		// Without its script it would send its text each time.
		{ look: null },
	];
	for (const { asker: _, ...change } of attempts)
		await assert.rejects(
			w.list(w.session, (list, ctx) => list.update({ automation, ...change }, ctx)),
			refused,
		);
	await assert.rejects(
		w.list(ed, (list, ctx) => list.update({ automation, look: look() }, ctx)),
		refused,
	);
	await assert.rejects(
		w.list(w.session, (list, ctx) => list.attempt({ session: w.session, look: look() }, ctx)),
		refused,
	);
	await w.list(ed, (list, ctx) => list.pause({ automation }, ctx));
	await assert.rejects(
		w.list(w.session, (list, ctx) => list.resume({ automation }, ctx)),
		refused,
	);
	const { setBy } = await w.list(ed, (list, ctx) => list.resume({ automation }, ctx));
	assert.equal(setBy.kind === "person" && setBy.person, ed.person);
});

it("a run nobody asked for sends nothing in a person's name", async () => {
	const { automation } = await w.create(w.owner, EVERY);
	await assert.rejects(
		w.list(w.session, (list, ctx) => list.run({ automation }, ctx)),
		/sends in a person's name/,
	);
	await w.list(w.session, (list, ctx) => list.run({ automation, asker: w.owner.person }, ctx));
	assert.equal((await w.fired(1)).length, 1);
	// One it sets itself stands on nobody's right.
	const mine = await w.create(w.session, EVERY);
	await w.list(w.session, (list, ctx) => list.run({ automation: mine.automation }, ctx));
	assert.deepEqual(
		(await w.firedData(2)).map(({ person }) => person),
		[w.owner.person, null],
	);
});

it("shows its script and runs to whoever may read the session, and to nobody else", async () => {
	const other = await w.makeSession("Other");
	const [vera, gus] = [await w.person("Vera", "viewer"), await w.person("Gus", "participant", other)];
	const { automation } = await make(w.owner);
	await until(automation, ([one]) => one?.outcome === "nothing");
	const read = (who: PagePerson, place = w.project) =>
		w.reading(who, place, async (list, ctx) => [
			await list.script({ automation }, ctx),
			(await list.runs({ automation }, ctx)).runs.length,
		]);
	assert.deepEqual(await read(vera), [script(), 1]);
	await assert.rejects(read(gus, other), /no automation you may see/);
	await assert.rejects(
		w.list(vera, (list, ctx) => list.run({ automation }, ctx)),
		/no automation you may change|no write here/,
	);
});

it("pauses instead of looking once whoever set it lost the right, or its agents may run nothing here", async () => {
	const pat = await w.person("Pat", "participant");
	const { automation } = await make(pat);
	await until(automation, ([one]) => one?.outcome === "nothing");
	await w.setRole(pat, "none");
	await w.pass(MINUTE);
	assert.equal((await w.until(automation, "paused", ({ state }) => state === "paused")).problem, "right");
	// Whoever set it reads nothing more of a session that isn't theirs.
	const other = await w.makeSession("Other");
	await w.setRole(pat, "participant", other);
	const kept = (await w.seen(pat, other)).find((row) => row.automation === automation);
	assert.deepEqual([kept?.look?.last, kept?.mayRemove, kept?.mayUse], [null, true, false]);
	await assert.rejects(
		w.reading(pat, other, (list, ctx) => list.runs({ automation }, ctx)),
		/no automation you may see/,
	);

	const mine = await make(w.owner);
	await until(mine.automation, ([one]) => one?.outcome === "nothing");
	await w.takeDevice();
	await w.pass(MINUTE);
	const now = await w.until(mine.automation, "paused", ({ state }) => state === "paused");
	assert.equal(now.problem, "machine");
	assert.equal((await runsOf(mine.automation))[0]?.times.length, 1);
	assert.equal(readFileSync(site, "utf8"), "1");
});

/** The cards in `who`'s Inbox once there are `count`. */
async function cards(who: PagePerson, count: number) {
	for (let tries = 0; tries < 300; tries++) {
		const found = await w.inbox(who);
		if (found.length === count) return found;
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	return assert.fail(`${JSON.stringify(await w.inbox(who))}`);
}

it("shows news to the person it runs for and to nobody else, and lends nobody's right with it", async () => {
	const [pat, vera] = [await w.person("Pat", "participant"), await w.person("Vera", "viewer")];
	const { automation } = await make(pat, { to: "inbox" });
	await until(automation, ([one]) => one?.outcome === "nothing");
	writeFileSync(site, "2");
	await w.pass(MINUTE);
	const [card] = await cards(pat, 1);
	assert.deepEqual([card!.report.kind, card!.report.news[0]?.title], ["news", "Now 2"]);
	for (const other of [w.owner, vera]) {
		assert.deepEqual(await w.inbox(other), []);
		await assert.rejects(w.answer(other, card!.request, { act: "hand" }));
	}
	assert.equal((await runsOf(automation))[0]?.sentAt, null);
	// The agent sees that there was news, not what it says.
	const told = () =>
		w.list(w.session, async (list, ctx) => [await list.list({}, ctx), await list.runs({ automation }, ctx)]);
	assert.doesNotMatch(JSON.stringify(await told()), /Now 2/);
	await assert.rejects(w.answer(pat, card!.request, { act: "end" }), /this card has no/);
	await w.answer(pat, card!.request, { act: "hand" });
	await until(automation, ([one]) => one?.sentAt != null);
	const [message] = await w.firedData(1);
	assert.deepEqual([message?.person, message?.news?.by, message?.news?.items[0]?.title], [null, "Pat", "Now 2"]);
});

it("gives news that was to go to a person to no agent, though the script is taken away while a model reads it", async () => {
	const { automation } = await make(w.owner, { question: "Is it more than five?", to: "inbox" });
	await until(automation, ([one]) => one?.outcome === "nothing");
	writeFileSync(site, "2");
	await w.pass(MINUTE);
	await until(automation, ([one]) => one?.outcome === "judging");
	await w.list(w.session, (list, ctx) => list.update({ automation, look: null, asker: w.owner.person }, ctx));
	await until(automation, ([one]) => one?.outcome === "passed");
	// What goes to the agent next is its text alone.
	await w.pass(MINUTE);
	assert.deepEqual(
		(await w.firedData(1)).map(({ news }) => news),
		[undefined],
	);
	const told = await w.list(w.session, (list, ctx) => list.runs({ automation }, ctx));
	assert.doesNotMatch(JSON.stringify(told), /Now 2/);
});

it("takes its cards back once the person it runs for lost their right, or it is deleted", async () => {
	const pat = await w.person("Pat", "participant");
	const { automation } = await make(pat, { to: "inbox" });
	const mine = await make(w.owner, { to: "inbox" });
	for (const each of [automation, mine.automation]) await until(each, ([one]) => one?.outcome === "nothing");
	writeFileSync(site, "2");
	await w.pass(MINUTE);
	const [card] = await cards(pat, 1);
	await cards(w.owner, 1);
	await w.list(w.owner, (list, ctx) => list.remove({ automation: mine.automation }, ctx));
	await cards(w.owner, 0);
	await w.setRole(pat, "none");
	assert.deepEqual(await w.inbox(pat), []);
	await assert.rejects(w.answer(pat, card!.request, { act: "hand" }));
	await w.pass(MINUTE);
	await w.until(automation, "paused", ({ state }) => state === "paused");
	await w.setRole(pat, "participant");
	await cards(pat, 0);
});
