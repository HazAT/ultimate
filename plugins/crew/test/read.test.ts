// Other chats, read by a project's @ultimate on a real server: with tool calls, and without what looks like a secret, in a
// run of owners alone; refused where somebody who reads its chat may not open the one read, and for a Private one where a
// person who is no owner reads its chat or may open that one, and always for what goes on into a session others may read.
import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	idOf,
	type SessionId,
	sessionOf,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { type PagePerson, person } from "@earendil-works/pi-roam/v1/testing";
import { isClosed } from "../../shared/closed.ts";
import { nearest } from "../../shared/things.ts";
import { MASKED_NOTE } from "../masked.ts";
import { answered, code, resultsOf, World } from "./world.ts";

const w = new World();
let ultimate: SessionId;
let other: WorkspaceId;
let runs = 0;
const tried = (call: string) =>
	`await (async () => { try { return JSON.stringify(await ${call}) ?? "done"; } catch (error) { return "refused: " + error.message; } })()`;
const read = (session: SessionId, shared = false) =>
	tried(`tools.ultimate__crew__tools__read_chat({ session: "${session}"${shared ? ", shared: true" : ""} })`);
const search = (query: string) => tried(`tools.ultimate__crew__tools__search_chats({ query: "${query}" })`);
const SECRET = `ghp_${"a1".repeat(18)}`;

/** The next run of @ultimate makes `calls` in one script, once `who` wrote to it; what each came to. */
async function asked(who: PagePerson, ...calls: string[]): Promise<string[]> {
	const end = `Done ${++runs}.`;
	const before = (await w.entries(ultimate, "it", () => true)).filter(({ kind }) => kind === "pi.assistant");
	const script = [...before.map(() => "(answered)"), code(`return [${calls.join(", ")}].join("\\n---\\n")`), end];
	await w.setModel(ultimate, await w.model(script));
	await w.say(ultimate, "Please", who);
	const entries = await w.entries(ultimate, end, answered(end));
	const parts = JSON.parse(resultsOf(entries).at(-1)!) as { text: string }[];
	const text = parts.flatMap((part) => (part.text === MASKED_NOTE ? [] : [part.text])).join("");
	return text.slice(text.indexOf("Output:\n") + "Output:\n".length).split("\n---\n");
}

/** A session in `workspace` that ran a tool call, whose arguments and output hold `SECRET`; `shared: false`: Private. */
async function worked(workspace: WorkspaceId, shared = true): Promise<SessionId> {
	const model = await w.model([code(`return "found ${SECRET} and more"`), "Worked."], workspace);
	const session = await w.asServer(async (ctx) => {
		const args = { workspace, name: "Work", input: { model, ...(!shared && { shared }) }, by: w.by };
		return sessionOf((await makeWorkspace(await ctx.get(Things, {}), SessionWorkspace, args, ctx)).workspace);
	});
	await w.say(session, "Look into it");
	await w.entries(session, "its work", answered("Worked."));
	return session;
}

before(async () => {
	await w.open();
	ultimate = await w.ultimate();
	other = await w.makeProject("Elsewhere");
});
after(() => w.close());

it("reads another project's chat with its tool calls, without the secret, in an owner's run", async () => {
	const there = await worked(other);
	const [page, found] = await asked(w.owner, read(there), search("Look into it"));
	const { steps, project, conversations } = JSON.parse(page!) as {
		steps: { who: string; text: string; tool?: string; args?: string; result?: string }[];
		project: string;
		conversations: unknown[];
	};
	assert.equal(project, "Elsewhere");
	assert.equal(conversations.length, 1);
	assert.ok(steps.some(({ who, text }) => who.includes("(person)") && text === "Look into it"));
	const call = steps.find(({ tool }) => tool === "codemode");
	assert.match(call?.args ?? "", /found \[removed: looked like a secret\] and more/);
	// The agent got it masked already, as every tool result.
	assert.match(call?.result ?? "", /found ‹masked, 40 chars› and more/);
	assert.doesNotMatch(page!, new RegExp(SECRET));
	assert.ok((JSON.parse(found!) as { session: string }[]).some(({ session }) => session === there));
});

it("reads a Private chat that owners alone may open, while owners alone read here", async () => {
	const closed = await worked(other, false);
	const [page, onward] = await asked(w.owner, read(closed), read(closed, true));
	assert.match(page!, /"tool":"codemode"/);
	// What goes on into a session others may read, as the self-improvement pass's coordinator, gets nothing of it.
	assert.match(onward!, /^refused: .*that chat is Private, and what is read here for `shared` goes on/s);
	assert.doesNotMatch(onward!, /codemode|Look into it/);
	const open = await worked(other);
	const [shared] = await asked(w.owner, read(open, true));
	assert.match(shared!, /"tool":"codemode"/);

	// Somebody who is no owner may open it.
	const sam = await person(w.server, { name: "Sam", in: [], role: "viewer" }, context);
	await w.asOwner(async (ctx) => {
		const share = withTicks(await ctx.get(Workspace, { workspace: closed }), "share")!;
		await share.setRole({ party: { kind: "person", person: sam.person }, role: "viewer" }, ctx);
	});
	const [theirs] = await asked(w.owner, read(closed));
	assert.match(theirs!, /^refused: .*Private and somebody who is no owner of this Pi may read it/s);
});

it("refuses a run a non-owner had a hand in, and what a reader here may not open", async () => {
	const there = await worked(other);
	const pat = await person(w.server, { name: "Pat", in: [w.project], role: "participant" }, context);
	const [theirs] = await asked(pat, read(there));
	assert.match(theirs!, /^refused: .*no chat is read in this run/s);

	const [elsewhere, found] = await asked(w.owner, read(there), search("Look into it"));
	assert.match(elsewhere!, /^refused: .*somebody who reads this chat may not read that one/s);
	assert.deepEqual(JSON.parse(found!), []);

	// A Private one, while Pat reads here.
	const closed = await worked(w.project, false);
	const [hidden] = await asked(w.owner, read(closed));
	assert.match(hidden!, /^refused: .*Private: it is read only where owners of this Pi alone read this chat/s);

	// One here that Pat may read too, until the session's agent is closed to them alone.
	const here = await worked(w.project);
	const [page] = await asked(w.owner, read(here));
	assert.match(page!, /"tool":"codemode"/);
	const agent = await w.asServer(async (ctx) => {
		const row = await nearest(here, AgentKind.name, "", ctx);
		return idOf(AgentKind, row!)!;
	});
	await w.asOwner(async (ctx) => {
		const share = withTicks(await ctx.get(Workspace, { workspace: here }), "share")!;
		await share.setRole({ party: { kind: "person", person: pat.person }, role: "none", thing: agent }, ctx);
	});
	const [shut] = await asked(w.owner, read(here));
	assert.match(shut!, /^refused: .*somebody who reads this chat may not read that one/s);
});

it("with `shared` refuses a chat that somebody who may open this project may not read, though they don't read here", async () => {
	const quinn = await person(w.server, { name: "Quinn", in: [w.project], role: "viewer" }, context);
	const agentOf = (session: SessionId) =>
		w.asServer(async (ctx) => idOf(AgentKind, (await nearest(session, AgentKind.name, "", ctx))!)!);
	const shut = (workspace: SessionId, thing?: Awaited<ReturnType<typeof agentOf>>) =>
		w.asOwner(async (ctx) => {
			const share = withTicks(await ctx.get(Workspace, { workspace }), "share")!;
			const party = { kind: "person", person: quinn.person } as const;
			await share.setRole({ party, role: "none", ...(thing !== undefined && { thing }) }, ctx);
		});
	const closed = (session: SessionId, project: WorkspaceId) =>
		w.asServer((ctx) => isClosed({ session, project }, w.server.host, ctx));
	// This chat itself, as the self-improvement pass asks before it starts a coordinator in the project.
	const self = tried("tools.ultimate__crew__tools__read_chat({ shared: true, after: 1000000000 })");
	const [mine] = await asked(w.owner, self);
	assert.match(mine!, /"steps":\[\]/);
	await shut(ultimate);
	// Closed to Quinn as a whole, and by its agent alone.
	const whole = await worked(w.project);
	const alone = await worked(w.project);
	const open = await worked(w.project);
	await shut(whole);
	await shut(alone, await agentOf(alone));

	const [a, aShared, b, bShared, c, closedHere] = await asked(
		w.owner,
		read(whole),
		read(whole, true),
		read(alone),
		read(alone, true),
		read(open, true),
		self,
	);
	// Here, where Quinn doesn't read, they may be read; nothing of them goes on to where Quinn does.
	assert.match(a!, /"tool":"codemode"/);
	assert.match(b!, /"tool":"codemode"/);
	for (const refused of [aShared!, bShared!]) {
		assert.match(refused, /^refused: .*somebody who may open this project may not read that chat/s);
		assert.doesNotMatch(refused, /codemode|Look into it/);
	}
	assert.match(c!, /"tool":"codemode"/);
	assert.match(closedHere!, /^refused: .*somebody who may open this project may not read that chat/s);

	// What escalation, landing's words and a branch's kept chat ask.
	assert.equal(await closed(whole, w.project), true);
	assert.equal(await closed(alone, w.project), true);
	assert.equal(await closed(open, w.project), false);
	assert.equal(await closed(alone, ultimate), false);
	// Escalation asks for @ultimate's readers: one of them, kept out of the chat's agent alone.
	const rae = await person(w.server, { name: "Rae", in: [w.project], role: "viewer" }, context);
	await w.asOwner(async (ctx) => {
		const share = withTicks(await ctx.get(Workspace, { workspace: open }), "share")!;
		const thing = await agentOf(open);
		await share.setRole({ party: { kind: "person", person: rae.person }, role: "none", thing }, ctx);
	});
	assert.equal(await closed(open, ultimate), true);
	// One with a role on @ultimate's agent alone reads it as well.
	const sky = await person(w.server, { name: "Sky", in: [], role: "viewer" }, context);
	const other = await worked(w.project);
	await w.asOwner(async (ctx) => {
		const share = withTicks(await ctx.get(Workspace, { workspace: ultimate }), "share")!;
		const thing = await agentOf(ultimate);
		await share.setRole({ party: { kind: "person", person: sky.person }, role: "viewer", thing }, ctx);
	});
	assert.equal(await closed(other, ultimate), true);
});
