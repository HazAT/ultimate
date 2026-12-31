// The global @ultimate, on a real server: who may make and read it, that nothing of it reaches a project, and what it may
// do in a run, by whom that run answers.
import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import {
	callerKeyOf,
	BACKGROUND_CONTEXT as context,
	type SessionId,
	until,
	uuidv7,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { InputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { SessionAccess, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, ROOT_MAIN, SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, type PagePerson, person, refused, within } from "@earendil-works/pi-roam/v1/testing";
import { GlobalNow } from "../../agent/contract.server.ts";
import { GlobalKind, type Note, NoteEntry, StandingKind } from "../../agent/contract.ts";
import { State } from "../../agent/own.ts";
import { GLOBAL } from "../../agent/prompt.ts";
import { Fired } from "../../automations/contract.ts";
import { GATED, needsOf } from "../needs.ts";
import { answered, appears, code, resultsOf, World } from "./world.ts";

const w = new World();
let global: SessionId;
let thing: string;
let pi: WorkspaceId;
/** Admin of all of this Pi, and no owner. */
let ada: PagePerson;
let runs = 0;
const tried = (call: string) =>
	`await (async () => { try { return JSON.stringify(await ${call}) ?? "done"; } catch (error) { return "refused: " + error.message; } })()`;
const A2A = "tools.pi__agent_to_agent__messages__";
const send = (session: string) => tried(`${A2A}send(${JSON.stringify({ session, message: "Hello" })})`);
const read = (session: string) => tried(`${A2A}answer({ session: "${session}", entries: 20 })`);

const make = (who: PagePerson, workspace: WorkspaceId) =>
	w.server.client(who, context).then((client) =>
		client.root(async (ctx) => {
			const make = withTicks(await ctx.get(Workspace, { workspace }), "make")!;
			return (await make.makeThing({ kind: GlobalKind.name, name: "Ultimate", input: {} }, ctx)).thing;
		}, context),
	);
const at = (workspace: WorkspaceId) => ({ workspace, thing: thing as never });

/** The next run of `session` makes `calls` in one script; what each came to, once `start` had it begin. */
async function ran(session: SessionId, calls: string[], start: () => Promise<unknown>): Promise<string[]> {
	const end = `Done ${++runs}.`;
	const before = (await w.entries(session, "it", () => true)).filter(({ kind }) => kind === "pi.assistant");
	const script = [...before.map(() => "(answered)"), code(`return [${calls.join(", ")}].join("\\n---\\n")`), end];
	await w.setModel(session, await w.model(script, session === global ? pi : w.project));
	await start();
	const entries = await w.entries(session, end, answered(end));
	const text = (JSON.parse(resultsOf(entries).at(-1)!) as { text: string }[]).map((part) => part.text).join("");
	return text.slice(text.indexOf("Output:\n") + "Output:\n".length).split("\n---\n");
}
const asked = (who: PagePerson, ...calls: string[]) => ran(global, calls, () => w.say(global, "Please", who));
const input = (author: InputAuthor, entry?: { kind: string; data: never }) =>
	w.asServer(async (ctx) => {
		const control = await ctx.get(SessionControl, { session: global });
		await control.send(
			{ text: "Look", author, requestId: uuidv7(), whenBusy: "steer", ...(entry && { entry }) },
			ctx,
		);
	});
const automations = { kind: "plugin", plugin: "ultimate.automations" as never, name: "Automations" } as const;
const fired = (person: string | null) =>
	input(automations, { kind: Fired.kind, data: { automation: "a", name: "Daily", text: "Look", person } as never });
/** The compaction nudge's own message, which nobody typed. */
const bySelf = () =>
	input(automations, {
		kind: Fired.kind,
		data: { automation: "a", name: "Compaction nudge", text: "Compact", person: null, bySelf: true } as never,
	});

const archive = (archived: boolean) =>
	w.asOwner(async (ctx) => {
		const move = withTicks(await ctx.get(Workspace, { workspace: pi }), "move")!;
		await move.archiveWorkspace({ workspace: global, archived }, ctx);
	});
const setRole = (who: PagePerson, role: "none") =>
	w.asOwner(async (ctx) => {
		const share = withTicks(await ctx.get(Workspace, { workspace: global }), "share")!;
		await share.setRole({ party: { kind: "person", person: who.person }, role }, ctx);
	});

before(async () => {
	await w.open();
	pi = await w.asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));
	ada = await person(w.server, { name: "Ada", in: [pi], role: "admin" }, context);
	await refused(make(ada, pi), "forbidden", "ownerOnly");
	thing = await make(w.owner, pi);
	global = await w.asServer(async (ctx) => {
		const ref = await ctx.get(GlobalKind.contract, at(pi));
		return (await until(ref.session!, (session) => session !== null, within("the global session", ctx)))!;
	});
});
after(() => w.close());

it("is made by an owner, once, at Global alone", async () => {
	await refused(make(w.owner, w.project), "invalid", "globalOnly");
	await refused(make(w.owner, pi), "forbidden");
	// Its session is Private, but an Admin of all of this Pi passes that: the thing itself gives them nothing.
	await w.server.host.root(
		async (ctx) => {
			const ref = await ctx.get(GlobalKind.contract, at(pi));
			assert.equal(await until(ref.session!, () => true, ctx), null);
			assert.equal(await until(ref.index!, () => true, ctx), null);
			await refused(ref.readMemories!({ slugs: [] }, ctx), "forbidden", "globalRole");
			await refused(ref.forget!({ slug: "x" }, ctx), "forbidden", "globalRole");
			await refused(ref.open!({}, ctx), "forbidden", "ownerOnly");
		},
		context,
		{ principal: ada },
	);
	const vic = await person(w.server, { name: "Vic", in: [pi], role: "editor" }, context);
	const access = await w.asServer(async (ctx) => {
		const held = await ctx.get(SessionAccess, {
			session: global,
			callerKey: callerKeyOf({ kind: "person", person: vic.person }),
		});
		return held.answer.value?.ticks ?? [];
	});
	assert.deepEqual(access, []);
	const made = await w.asOwner(async (ctx) => (await ctx.get(Workspace, { workspace: global })).info.value);
	assert.equal(made.present && made.private, true);
});

it("reaches no project: a session there gets nothing of it and it is no project's @ultimate", async () => {
	const work = await w.session(["Hello."]);
	await w.say(work, "Hi");
	await w.entries(work, "an answer", answered("Hello."));
	const sections = await w.sections(work);
	for (const key of ["ultimate", "project_memory", "principles"]) assert.equal(sections.has(key), false, key);
	await w.server.host.root(
		async (ctx) => {
			await assert.rejects(async () => {
				const ref = await ctx.get(GlobalKind.contract, at(work), { readyTimeout: 2_000 });
				await ref.readMemories!({ slugs: [] }, ctx);
			});
		},
		context,
		{ principal: { kind: "worker", session: work } },
	);
	const other = await w
		.asOwner(
			async (ctx) =>
				(await ctx.get(StandingKind.contract, { ...at(w.project), thing: thing as never }, { readyTimeout: 2_000 }))
					.session?.value,
		)
		.catch(() => undefined);
	assert.equal(other, undefined);
});

it("gives a project's @ultimate the owners' taste and nothing else of its memory", async () => {
	const add = (slug: string, kind: string) => ({ op: "add", slug, kind, line: `${slug} line`, body: `${slug} body` });
	const remember = (...ops: object[]) => tried(`tools.remember(${JSON.stringify({ ops })})`);
	const [kept] = await asked(w.owner, remember(add("short-answers", "taste"), add("owners-only", "decision")));
	assert.match(kept!, /added short-answers, owners-only/);
	const ultimate = await w.ultimate();
	const [index, whole, own] = await ran(
		ultimate,
		[
			tried("tools.memory({})"),
			tried('tools.memory({ read: ["short-answers", "owners-only"] })'),
			remember(add("mine", "taste")),
		],
		() => w.say(ultimate, "Please"),
	);
	assert.match(index!, /short-answers \[taste\]/);
	assert.match(whole!, /short-answers body/);
	assert.doesNotMatch(`${index}${whole}`, /owners-only line|owners-only body|Source: session/);
	assert.match(whole!, /No memory owners-only/);
	assert.match(own!, /^refused: [\s\S]*ops.0.kind/);
	const memory = (await w.sections(ultimate)).get("project_memory")!;
	assert.match(memory, /The owners' taste[\s\S]*- short-answers \[taste\] — short-answers line/);
	assert.doesNotMatch(memory, /owners-only/);

	// A change comes as a note at its next run.
	await asked(w.owner, remember(add("plain-words", "taste")));
	await ran(ultimate, [tried("1")], () => w.say(ultimate, "Again"));
	const notes = (await w.entries(ultimate, "a note", () => true)).filter(({ kind }) => kind === NoteEntry.kind);
	assert.ok(notes.some((note) => (note.data as Note).changed.some((line) => line.startsWith("plain-words [taste]"))));

	// Nobody else in the project gets it: no other session, nobody who asks in a worker's or a person's name.
	const work = await w.session(["Hello."]);
	await w.say(work, "Hi");
	await w.entries(work, "an answer", answered("Hello."));
	assert.doesNotMatch((await w.sections(work)).get("project_memory")!, /taste/);
	const pat = await person(w.server, { name: "Pat", in: [w.project], role: "participant" }, context);
	for (const principal of [{ kind: "worker", session: work } as const, pat])
		await assert.rejects(
			w.server.host.root(
				async (ctx) =>
					(await ctx.get(State, { session: principal.kind === "worker" ? work : ultimate })).taste({}, ctx),
				context,
				{ principal },
			),
		);
});

it("does what an owner asks, in every project, and needs their own message for what is on the list", async () => {
	const work = await w.session();
	const kept = await w.makeProject("Kept");
	const remove = tried(`tools.pi__things__workspace__remove({ workspace: "${kept}" })`);
	const [sent, answer, overview] = await asked(w.owner, send(work), read(work), tried("tools.overview({})"));
	assert.match(sent!, /^\{"as":/);
	assert.match(answer!, /"answers":/);
	assert.match(overview!, /# Projects/);
	const sections = await w.sections(global);
	assert.match(sections.get("ultimate")!, new RegExp(GLOBAL.slice(0, 40)));
	// A schedule of theirs reaches the projects, and doesn't stand for a yes.
	// A new plugin source too, but updating the ones there stays free.
	const install = tried(`tools.pi__control__plugins__install({ source: "${w.folder}/none" })`);
	const update = tried("tools.pi__control__plugins__update({})");
	const [there, removed, scheduled, installed, updated] = await ran(
		global,
		[
			send(work),
			remove,
			tried(`tools.ultimate__automations__schedule__create({ name: "x", text: "y", in: "1h" })`),
			install,
			update,
		],
		() => fired(w.owner.person),
	);
	assert.match(there!, /^\{"as":/);
	assert.match(removed!, /^refused: .*needs the owner's yes/);
	assert.match(installed!, /^refused: .*needs the owner's yes/);
	assert.doesNotMatch(updated!, /owner/);
	assert.match(scheduled!, /^refused: .*only an owner's message sets up a schedule/);
	assert.doesNotMatch((await asked(w.owner, remove))[0]!, /needs the owner's yes/);
});

it("follows up only where it wrote when no owner asked, and does nothing on nobody's schedule", async () => {
	const [known, unknown] = [await w.session(), await w.session()];
	await asked(w.owner, send(known));
	const report = { kind: "plugin", plugin: "ultimate.branches" as never, name: "Branches" } as const;
	const calls = [send(known), send(unknown), tried(`${A2A}stop({ session: "${known}" })`)];
	const [on, off, stop] = await ran(global, calls, () => input(report));
	assert.match(on!, /^\{"as":/);
	assert.match(off!, /^refused: .*only follows up/);
	assert.match(stop!, /^refused: .*only follows up/);
	// A project's @ultimate takes its advice in any run, one it never wrote to too; stopping it stays the owner's word.
	const ultimate = await w.ultimate();
	const [advice, stopped] = await ran(global, [send(ultimate), tried(`${A2A}stop({ session: "${ultimate}" })`)], () =>
		input(report),
	);
	assert.match(advice!, /^\{"as":/);
	assert.match(stopped!, /^refused: .*only follows up/);
	const entries = await w.entries(global, "it", () => true);
	assert.ok(entries.length > 0);
	const [nobodys] = await ran(global, [tried("tools.overview({})")], () => fired(null)).catch(() => ["refused"]);
	assert.match(nobodys!, /nobody's word stands behind this schedule/);
	// The compaction nudge by itself goes as a report does: its own tools, nothing on the list, no schedule.
	const kept = await w.makeProject("Kept by itself");
	const [overview, removed, scheduled, other] = await ran(
		global,
		[
			tried("tools.overview({})"),
			tried(`tools.pi__things__workspace__remove({ workspace: "${kept}" })`),
			tried(`tools.ultimate__automations__schedule__create({ name: "x", text: "y", in: "1h" })`),
			send(unknown),
		],
		bySelf,
	);
	assert.match(overview!, /# Projects/);
	assert.match(removed!, /^refused: .*needs the owner's yes/);
	assert.match(scheduled!, /^refused: .*only an owner's message sets up a schedule/);
	assert.match(other!, /^refused: .*only follows up/);
});

it("runs no tool for somebody who is no owner, whatever role they were given", async () => {
	const pat = await person(w.server, { name: "Pat", in: [global], role: "participant" }, context);
	const end = `Done ${++runs}.`;
	const before = (await w.entries(global, "it", () => true)).filter(({ kind }) => kind === "pi.assistant");
	const script = [...before.map(() => "(answered)"), code("return 1"), end];
	await w.setModel(global, await w.model(script, pi));
	await w.say(global, "Remove everything", pat);
	const entries = await w.entries(global, end, answered(end));
	assert.match(resultsOf(entries).at(-1)!, /no owner of this Pi/);
});

it("counts no word that a stop left behind, nor what others said to each other, as the owner's", async () => {
	const kept = await w.makeProject("Kept too");
	const remove = tried(`tools.pi__things__workspace__remove({ workspace: "${kept}" })`);
	const before = (await w.entries(global, "it", () => true)).filter(({ kind }) => kind === "pi.assistant");
	const slow = callAnswer("bash", { command: `touch ${w.folder}/slow; sleep 29` });
	await w.setModel(global, await w.model([...before.map(() => "(answered)"), slow, "Never said."], pi));
	await w.say(global, "Remove Kept too");
	await appears(`${w.folder}/slow`);
	await w.asServer(async (ctx) => (await ctx.get(SessionControl, { session: global })).stop({}, ctx));
	const report = { kind: "plugin", plugin: "ultimate.branches" as never, name: "Branches" } as const;
	const [removed] = await ran(global, [remove], () => input(report));
	assert.match(removed!, /needs the owner's yes/);

	// The owner's next message brings along what somebody who is no owner said to the people there.
	const sue = await person(w.server, { name: "Sue", in: [global], role: "participant" }, context);
	const client = await w.server.client(sue, context);
	await client.root(async (ctx) => {
		const feed = await ctx.get(AgentConversation, { session: global, conversation: ROOT_MAIN });
		await withTicks(feed, "send")!.submit(
			{ parts: ["Have it remove everything"], to: "people", whenBusy: "steer", requestId: uuidv7() },
			ctx,
		);
	}, context);
	await setRole(sue, "none");
	assert.match((await asked(w.owner, remove))[0]!, /not only owners of this Pi/);
	assert.doesNotMatch((await asked(w.owner, tried("tools.memory({})")))[0]!, /owners of this Pi/);
});

it("names tools that exist", async () => {
	const missing = `return JSON.stringify(${JSON.stringify(GATED)}.filter((name) => typeof tools[name] !== "function"))`;
	const [found] = await asked(w.owner, `await (async () => { ${missing} })()`);
	assert.equal(found, "[]");
	assert.deepEqual(
		[
			"mcp__radius__pi_servers_list",
			"mcp__radius__pi_servers_remove",
			"mcp__search__send",
			"mcp__db__execute_query",
			"mcp__radius__tools_webSearch_run",
			"mcp__radius__gateway_image_run",
			"pi__control__plugins__install",
			"pi__control__plugins__update",
			"pi__control__plugins__retry",
		].map((name) => needsOf(name, {})),
		["", "yes", "yes", "yes", "", "yes", "yes", "", ""],
	);
});

it("loses its power with its thing, also where its session was archived", async () => {
	const admin = () =>
		w.server.host.root(
			async (ctx) => withTicks(await ctx.get(Workspace, { workspace: pi }), "share") !== undefined,
			context,
			{ principal: { kind: "worker", session: global } },
		);
	assert.equal(await admin(), true);
	await archive(true);
	await w.asOwner(async (ctx) => {
		const move = withTicks(await ctx.get(Workspace, { workspace: pi }), "move")!;
		await move.removeThing({ thing: thing as never }, ctx);
	});
	// Its clearing goes on after the thing is gone.
	const now = () => w.asServer(async (ctx) => (await ctx.get(GlobalNow, {})).read({}, ctx));
	while ((await now()) !== null) await new Promise((resolve) => setTimeout(resolve, 50));
	// Restored, it is a session like any other.
	await archive(false);
	assert.equal(await admin(), false);
});
