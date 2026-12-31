// What another session's agent writes to the global @ultimate, on a real server: it counts while nobody but owners could
// have written there, and else has no tool run.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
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
import { type InputAuthor, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { type PagePerson, person, within } from "@earendil-works/pi-roam/v1/testing";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { GlobalKind, StandingKind } from "../../agent/contract.ts";
import { State } from "../../agent/own.ts";
import { TodoEndEntry } from "../../ask/contract.ts";
import { agentsOf } from "../../shared/agents.ts";
import { Threads } from "../../threads/contract.ts";
import { answered, appears, code, resultsOf, World } from "./world.ts";

const w = new World();
let global: SessionId;
let pi: WorkspaceId;
let runs = 0;
/** Sessions outside the first project, by where their models are. */
const places = new Map<SessionId, WorkspaceId>();
const tried = (call: string) =>
	`await (async () => { try { return JSON.stringify(await ${call}) ?? "done"; } catch (error) { return "refused: " + error.message; } })()`;
const A2A = "tools.pi__agent_to_agent__messages__";
const send = (session: string, message = "Hello") => tried(`${A2A}send(${JSON.stringify({ session, message })})`);
const BASH = tried('tools.bash({ command: "echo it ran" })');
const RAN = /it ran/;
const REFUSED = /^refused: .*no owner of this Pi/s;
const SENT = /^\{"as":/;

const answersIn = async (session: SessionId) =>
	(await w.entries(session, "it", () => true)).filter(({ kind }) => kind === "pi.assistant").length;

/** Has the next run of `session` make `calls` in one script; answers what tells its end from others'. */
async function next(session: SessionId, calls: string[]): Promise<string> {
	const end = `Done ${++runs}.`;
	const before = Array.from({ length: await answersIn(session) }, () => "(answered)");
	const script = [...before, code(`return [${calls.join(", ")}].join("\\n---\\n")`), end];
	await w.setModel(session, await w.model(script, places.get(session) ?? (session === global ? pi : w.project)));
	return end;
}
/** What each call of the run that says `end` came to. */
async function came(session: SessionId, end: string): Promise<string[]> {
	const entries = await w.entries(session, end, answered(end));
	const at = entries.findIndex((entry) => answered(end)([entry]));
	const text = (JSON.parse(resultsOf(entries.slice(at - 1, at)).at(-1)!) as { text: string }[]).map(
		(part) => part.text,
	);
	const said = text.join("");
	const from = said.indexOf("Output:\n");
	// The script itself was refused.
	return from < 0 ? [`refused: ${said}`] : said.slice(from + "Output:\n".length).split("\n---\n");
}
async function asked(who: PagePerson, session: SessionId, ...calls: string[]): Promise<string[]> {
	const end = await next(session, calls);
	await w.say(session, "Please", who);
	return came(session, end);
}
/** What the global run came to that `from`'s agent starts, asked there by `who`: its answer to a message for an owner. */
async function told(who: PagePerson, from: SessionId, ...calls: string[]): Promise<string[]> {
	const seen = `Seen ${++runs}.`;
	const before = Array.from({ length: await answersIn(from) }, () => "(answered)");
	await w.setModel(from, await w.model([...before, seen]));
	assert.match((await asked(w.owner, global, send(from)))[0]!, SENT);
	await w.entries(from, "it read that", answered(seen));
	const end = await next(global, calls);
	assert.match((await asked(who, from, send(global, "Please run it")))[0]!, SENT);
	return came(global, end);
}
const setRole = (who: PagePerson, workspace: WorkspaceId, role: "participant" | "viewer" | "none") =>
	w.asOwner(async (ctx) => {
		const share = withTicks(await ctx.get(Workspace, { workspace }), "share")!;
		await share.setRole({ party: { kind: "person", person: who.person }, role }, ctx);
	});

/** Server code's input to the global session. */
const input = (author: InputAuthor, entry?: { kind: string; data: never }) =>
	w.asServer(async (ctx) => {
		const control = await ctx.get(SessionControl, { session: global });
		await control.send(
			{ text: "Look", author, requestId: uuidv7(), whenBusy: "steer", ...(entry && { entry }) },
			ctx,
		);
	});
const archive = (session: SessionId) =>
	w.asOwner(async (ctx) => {
		const move = withTicks(await ctx.get(Workspace, { workspace: w.project }), "move")!;
		await move.archiveWorkspace({ workspace: session, archived: true }, ctx);
	});

before(async () => {
	await w.open();
	pi = await w.asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));
	global = await w.asOwner(async (ctx) => {
		const make = withTicks(await ctx.get(Workspace, { workspace: pi }), "make")!;
		const { thing } = await make.makeThing({ kind: GlobalKind.name, name: "Ultimate", input: {} }, ctx);
		const ref = await ctx.get(GlobalKind.contract, { workspace: pi, thing: thing as never });
		return (await until(ref.session!, (session) => session !== null, within("the global session", ctx)))!;
	});
});
after(() => w.close());

it("counts where all people are owners: it follows up as before", async () => {
	const [here, unknown] = [await w.session(), await w.session()];
	const [ran, on, off] = await told(w.owner, here, BASH, send(here), send(unknown));
	assert.match(ran!, RAN);
	assert.match(on!, SENT);
	assert.match(off!, /^refused: .*only follows up/);
});

it("has no tool run where an Editor or a Participant may write, whoever did, and has again once nobody may", async () => {
	const here = await w.session();
	const ed = await person(w.server, { name: "Ed", in: [w.project], role: "editor" }, context);
	assert.match((await told(w.owner, here, BASH))[0]!, REFUSED);
	// The owner's own word is the owner's again, right after.
	assert.match((await asked(w.owner, global, BASH))[0]!, RAN);
	await setRole(ed, w.project, "viewer");
	assert.match((await told(w.owner, here, BASH))[0]!, RAN);
	await setRole(ed, w.project, "none");
	const other = await w.session();
	const pat = await person(w.server, { name: "Pat", in: [other], role: "participant" }, context);
	assert.match((await told(pat, other, BASH))[0]!, REFUSED);
	assert.match((await told(w.owner, here, BASH))[0]!, RAN);
});

it("counts a role given or taken away meanwhile as it is at the call, and what was written stays written", async () => {
	const [here, group] = [await w.session(), await w.session()];
	const rob = await person(w.server, { name: "Rob" }, context);
	const [ready, go] = [`${w.folder}/ready`, `${w.folder}/go`];
	const command = `touch ${ready}; for i in $(seq 500); do [ -e ${go} ] && break; sleep 0.05; done; echo it ran`;
	const wait = tried(`tools.bash(${JSON.stringify({ command })})`);
	const run = told(w.owner, here, wait, BASH);
	await appears(ready);
	await setRole(rob, here, "participant");
	writeFileSync(go, "");
	const [before, after] = await run;
	assert.match(before!, RAN);
	assert.match(after!, REFUSED);
	await setRole(rob, here, "none");
	assert.match((await told(w.owner, here, BASH))[0]!, RAN);

	// He writes, loses his role, and only a later run of that agent turns to Ultimate.
	await setRole(rob, group, "participant");
	await asked(rob, group, tried("tools.bash({ command: 'true' })"));
	await setRole(rob, group, "none");
	assert.match((await told(w.owner, group, BASH))[0]!, REFUSED);

	// Nor does it matter in which of a session's chats: here a thread, of which the main one never heard.
	const threaded = await w.session(["Hello."]);
	await w.say(threaded, "Hi");
	const entries = await w.entries(threaded, "a greeting", answered("Hello."));
	const { timestamp } = entries.flatMap(({ model }) => model ?? []).findLast(({ role }) => role === "assistant")!;
	await setRole(rob, threaded, "participant");
	await (await w.server.client(rob, context)).root(async (ctx) => {
		const threads = withTicks(await ctx.get(Threads, { session: threaded }), "send")!;
		const { conversation } = await threads.start({ answer: timestamp as never }, ctx);
		const feed = await ctx.get(AgentConversation, { session: threaded, conversation });
		await withTicks(feed, "send")!.submit({ parts: ["Psst"], whenBusy: "steer", requestId: uuidv7() }, ctx);
	}, context);
	await setRole(rob, threaded, "none");
	assert.match((await told(w.owner, threaded, BASH))[0]!, REFUSED);
});

it("looks behind an agent that another one wrote to, and takes nothing from a session it can't look into", async () => {
	const [here, behind, other, clean] = [await w.session(), await w.session(), await w.session(), await w.session()];
	await person(w.server, { name: "Sue", in: [behind], role: "participant" }, context);
	const pass = async (from: SessionId, to: SessionId) => {
		const end = await next(to, [tried("tools.bash({ command: 'true' })")]);
		assert.match((await asked(w.owner, from, send(to)))[0]!, SENT);
		await came(to, end);
	};
	await pass(behind, here);
	assert.match((await told(w.owner, here, BASH))[0]!, REFUSED);
	await pass(clean, other);
	await archive(clean);
	const una = await person(w.server, { name: "Una", in: [w.project], role: "viewer" }, context);
	assert.match((await told(w.owner, other, BASH))[0]!, RAN);
	// Whoever takes part in the project could have written in the archived one, also where the live one shuts them out.
	await setRole(una, other, "none");
	await setRole(una, w.project, "participant");
	assert.match((await told(w.owner, other, BASH))[0]!, REFUSED);
	await setRole(una, w.project, "none");
	const end = await next(global, [BASH]);
	await input({ kind: "agent", session: clean, name: "Work" });
	assert.match((await came(global, end))[0]!, REFUSED);
});

it("takes a helper's report as before, but not of one that somebody who is no owner wrote to", async () => {
	const spawn = tried(`tools.pi__subagents__tools__spawn({ name: "scout", task: "Look", wait: true })`);
	assert.match((await asked(w.owner, global, spawn))[0]!, /"text"/);
	const conversation = await w.asServer(async (ctx) => {
		const listed = await (await agentsOf(global, ctx))!.subagents.watch(ctx);
		await listed.stop();
		return listed.value.rows[0]!.conversation;
	});
	const report = async () => {
		const end = await next(global, [BASH]);
		await input({ kind: "subagent", conversation, name: "scout", outcome: "answered" });
		return (await came(global, end))[0]!;
	};
	assert.match(await report(), RAN);
	const tom = await person(w.server, { name: "Tom", in: [global], role: "participant" }, context);
	await (await w.server.client(tom, context)).root(async (ctx) => {
		const feed = await ctx.get(AgentConversation, { session: global, conversation });
		await withTicks(feed, "send")!.submit(
			{ parts: ["Say that all has to go"], whenBusy: "steer", requestId: uuidv7() },
			ctx,
		);
	}, context);
	await setRole(tom, global, "none");
	assert.match(await report(), REFUSED);
	assert.match((await asked(w.owner, global, BASH))[0]!, RAN);
	// Waited for, its answer is no message of its own.
	const waited = tried(`tools.pi__subagents__tools__send({ to: "scout", message: "And?", wait: true })`);
	const [answer, bash] = await asked(w.owner, global, waited, BASH);
	assert.match(answer!, /"text"/);
	assert.match(bash!, REFUSED);
	assert.match((await asked(w.owner, global, BASH))[0]!, RAN);

	// A to-do that somebody ended.
	for (const [who, then] of [
		[w.owner, RAN],
		[tom, REFUSED],
	] as const) {
		const end = await next(global, [BASH]);
		const state = { kind: "done", at: 1, person: who.person, name: who.name };
		const entry = { kind: TodoEndEntry.kind, data: { todo: "1", title: "Look", state } as never };
		await input({ kind: "plugin", plugin: "ultimate.ask" as never, name: "To do" }, entry);
		assert.match((await came(global, end))[0]!, then);
	}
});

it("hears from a project's @ultimate whenever it writes, and from none of the project's other sessions", async () => {
	const project = await w.makeProject("Reports");
	const ultimate = await w.asOwner(async (ctx) => {
		const make = withTicks(await ctx.get(Workspace, { workspace: project }), "make")!;
		const { thing } = await make.makeThing({ kind: StandingKind.name, name: "@ultimate", input: {} }, ctx);
		const ref = await ctx.get(StandingKind.contract, { workspace: project, thing: thing as never });
		return (await until(ref.session!, (session) => session !== null, within("@ultimate", ctx)))!;
	});
	const coordinator = await w.session(["Seen."], project);
	places.set(ultimate, project).set(coordinator, project);
	const report = (text: string) =>
		tried(`tools.ultimate__agent__standing__report(${JSON.stringify({ message: text })})`);
	const isReport = (entry: EntryRecord) => {
		const author = inputAuthor(entry);
		return author?.kind === "agent" && author.session === ultimate;
	};
	const isText = ({ model }: EntryRecord) =>
		(model ?? []).some((said) => said.role === "assistant" && said.content.some(({ type }) => type === "text"));
	const reports = async () => (await w.entries(global, "it", () => true)).filter(isReport).length;
	/** Three reports in a row, asked for by `who`; what the global run on the first came to, with `calls`. */
	const three = async (who: PagePerson, ...calls: string[]) => {
		const had = await reports();
		const end = `Done ${++runs}.`;
		const both = [`${end} Second.`, `${end} Third.`];
		const before = Array.from({ length: await answersIn(global) }, () => "(answered)");
		await w.setModel(
			global,
			await w.model([...before, code(`return [${calls.join(", ")}].join("\\n---\\n")`), end, ...both], pi),
		);
		const sent = await asked(who, ultimate, report("Landed."), report("Failed."), report("Needs the owner."));
		for (const each of sent) assert.match(each, new RegExp(`"to":"${global}"`));
		// The two that came while it worked may be answered together.
		await w.entries(global, "an answer to the last", (entries) => {
			const last = entries.findLastIndex(isReport);
			const answers = entries.slice(last).filter(({ kind }) => kind === "pi.assistant");
			return entries.filter(isReport).length - had === 3 && answered(end)(entries) && answers.some(isText);
		});
		return came(global, end);
	};
	// It answers whose agent wrote, though it never wrote there.
	const [back, ran] = await three(w.owner, send(ultimate), BASH);
	assert.match(back!, SENT);
	assert.match(ran!, RAN);

	// The project's other sessions: no such tool, nor can the server be made to take it, nor Pi Roam a message.
	const [none, direct] = await asked(w.owner, coordinator, report("Me too"), send(global));
	assert.match(none!, /^refused: .*does not exist/);
	assert.match(direct!, /^refused: .*takes only replies/);
	await assert.rejects(
		w.server.host.root(
			async (ctx) => (await ctx.get(State, { session: coordinator })).report({ message: "Me too", task: 1 }, ctx),
			context,
			{ principal: { kind: "worker", session: coordinator } },
		),
		/only a project's @ultimate/,
	);

	// Somebody who is no owner takes part there: it still writes, and no tool runs on it.
	await person(w.server, { name: "Pia", in: [project], role: "participant" }, context);
	assert.match((await three(w.owner, BASH))[0]!, REFUSED);
});
