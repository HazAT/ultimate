// A side chat beside the global @ultimate, on a real server: while owners alone read it, its agent reads other chats,
// Ultimate's memory and overview, and reports to Ultimate, which wakes; shared with somebody who is no owner, moved into a
// project, or asked by any other session, the server refuses all of it.
import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	type SessionId,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import { person, within } from "@earendil-works/pi-roam/v1/testing";
import { GlobalKind } from "../../agent/contract.ts";
import { BesideGlobal } from "../own.ts";
import { GLOBAL_SIDE } from "../prompt.ts";
import { answered, code, resultsOf, World } from "./world.ts";

const w = new World();
let pi: WorkspaceId;
let global: SessionId;
let runs = 0;
const tried = (call: string) =>
	`await (async () => { try { return JSON.stringify(await ${call}) ?? "done"; } catch (error) { return "refused: " + error.message; } })()`;
const crew = (verb: string, args: object = {}) =>
	tried(`tools.ultimate__crew__tools__${verb}(${JSON.stringify(args)})`);

/** The next run of `session`, at `workspace`, makes `calls` in one script once the owner wrote; what each came to. */
async function ran(session: SessionId, workspace: WorkspaceId, ...calls: string[]): Promise<string[]> {
	const end = `Done ${++runs}.`;
	const before = (await w.entries(session, "it", () => true)).filter(({ kind }) => kind === "pi.assistant");
	const script = [...before.map(() => "(answered)"), code(`return [${calls.join(", ")}].join("\\n---\\n")`), end];
	await w.setModel(session, await w.model(script, workspace));
	await w.say(session, "Please");
	const entries = await w.entries(session, end, answered(end));
	const text = (JSON.parse(resultsOf(entries).at(-1)!) as { text: string }[]).map((part) => part.text).join("");
	return text.slice(text.indexOf("Output:\n") + "Output:\n".length).split("\n---\n");
}

/** The server's answer to `session`'s own worker asking for the memory for a call that is in no run. */
const asked = (session: SessionId) =>
	w.server.host.root(
		async (ctx) => (await ctx.get(BesideGlobal, { session })).memory({ conversation: ROOT_MAIN, task: 1 }, ctx),
		context,
		{ principal: { kind: "worker", session } },
	);

before(async () => {
	await w.open();
	pi = await w.asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));
	const client = await w.server.client(w.owner, context);
	global = await client.root(async (ctx) => {
		const make = withTicks(await ctx.get(Workspace, { workspace: pi }), "make")!;
		const { thing } = await make.makeThing({ kind: GlobalKind.name, name: "Ultimate", input: {} }, ctx);
		const ref = await ctx.get(GlobalKind.contract, { workspace: pi, thing: thing as never });
		return (await until(ref.session!, (session) => session !== null, within("the global session", ctx)))!;
	}, context);
	const op = { op: "add", slug: "why-roam", kind: "decision", line: "Why roam line", body: "Why roam body" };
	const [kept] = await ran(global, pi, tried(`tools.remember(${JSON.stringify({ ops: [op] })})`));
	assert.match(kept!, /added why-roam/);
});
after(() => w.close());

it("reads chats, Ultimate's memory and overview, and reports to Ultimate, which wakes, while owners alone read it", async () => {
	const there = await w.session(["Looked into it."]);
	await w.say(there, "Look into the cache");
	await w.entries(there, "its answer", answered("Looked into it."));
	const side = await w.session(["Seen."], pi);
	const heard = (await w.entries(global, "it", () => true)).filter(({ kind }) => kind === "pi.assistant");
	await w.setModel(global, await w.model([...heard.map(() => "(answered)"), "Noted."], pi));
	const [read, found, index, whole, overview, report] = await ran(
		side,
		pi,
		crew("read_chat", { session: there }),
		crew("search_chats", { query: "Look into the cache" }),
		crew("memory"),
		crew("memory", { read: ["why-roam", "none"] }),
		crew("overview"),
		crew("report", { message: "Remember: the cache stays." }),
	);
	assert.match(read!, /Look into the cache/);
	assert.ok((JSON.parse(found!) as { session: string }[]).some(({ session }) => session === there));
	assert.match(index!, /why-roam \[decision\] — Why roam line/);
	assert.match(whole!, /Why roam body/);
	assert.match(whole!, /No memory none/);
	assert.match(overview!, /# Plugins/);
	assert.equal(JSON.parse(report!).to, global);
	assert.ok((await w.sections(side)).get("side_conversation")?.includes(GLOBAL_SIDE));

	// It comes as the side chat's agent's words, and wakes Ultimate.
	const entries = await w.entries(global, "the report", (all) =>
		all.some((entry) => inputAuthor(entry)?.kind === "agent"),
	);
	const at = entries.findIndex((entry) => inputAuthor(entry)?.kind === "agent");
	const author = inputAuthor(entries[at]!);
	assert.equal(author?.kind === "agent" && author.session, side);
	assert.match(JSON.stringify(entries[at]), /advice[\s\S]*Remember: the cache stays/);
	await w.entries(global, "its answer", answered("Noted."));
});

it("refuses all of it once somebody who is no owner may read the side chat, and to any other session", async () => {
	const side = await w.session(["Seen."], pi);
	// It passes as a side chat, and only then looks for the run.
	await assert.rejects(asked(side), /this call was not found in its conversation/);
	const sam = await person(w.server, { name: "Sam", in: [], role: "viewer" }, context);
	await w.asOwner(async (ctx) => {
		const share = withTicks(await ctx.get(Workspace, { workspace: side }), "share")!;
		await share.setRole({ party: { kind: "person", person: sam.person }, role: "viewer" }, ctx);
	});
	await assert.rejects(asked(side), /only a side chat beside Ultimate above all projects/);
	const [memory, report, read] = await ran(
		side,
		pi,
		crew("memory"),
		crew("report", { message: "Shared" }),
		crew("read_chat", { session: global }),
	);
	for (const each of [memory, report, read]) assert.match(each!, /^refused: /);
	assert.doesNotMatch(`${memory}${read}`, /why-roam|Why roam/);
	assert.equal((await w.sections(side)).has("side_conversation"), false);

	// A session of a project, and the global one itself, are no side chats.
	await assert.rejects(asked(await w.session()), /only a side chat beside Ultimate/);
	await assert.rejects(asked(global), /only a side chat beside Ultimate/);
});

it("sends nothing up once somebody who is no owner may read Ultimate's chat", async () => {
	const side = await w.session(["Seen."], pi);
	const vic = await person(w.server, { name: "Vic", in: [], role: "viewer" }, context);
	await w.asOwner(async (ctx) => {
		const share = withTicks(await ctx.get(Workspace, { workspace: global }), "share")!;
		await share.setRole({ party: { kind: "person", person: vic.person }, role: "viewer" }, ctx);
	});
	const [report, memory] = await ran(side, pi, crew("report", { message: "Owners only" }), crew("memory"));
	assert.match(report!, /^refused: .*somebody who is no owner of this Pi may read Ultimate's chat/s);
	assert.match(memory!, /why-roam/);
	const said = await w.entries(global, "it", () => true);
	assert.doesNotMatch(JSON.stringify(said), /Owners only/);
});
