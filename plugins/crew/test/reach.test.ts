// Other projects' sessions, on a real server: for whom @ultimate and its project's sessions read, message and stop them,
// from a script in code mode as the agents do it.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	type JsonObject,
	type SessionId,
	ThingsList,
	until,
	uuidv7,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { InputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation, ROOT_MAIN, SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, type PagePerson, person, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { StandingKind } from "../../agent/contract.ts";
import { noteText } from "../../branches/news.ts";
import { Notes } from "../../branches/own.ts";
import { ThreadNote, Threads } from "../../threads/contract.ts";
import { answered, appears, code, resultsOf, World } from "./world.ts";

const A2A = "tools.pi__agent_to_agent__messages__";
const tried = (call: string) =>
	`await (async () => { try { return JSON.stringify(await ${call}); } catch (error) { return "refused: " + error.message; } })()`;
const read = (session: string) => tried(`${A2A}answer({ session: "${session}" })`);
const write = (session: string, message = "Hello there") =>
	tried(`${A2A}send(${JSON.stringify({ session, message })})`);
const stop = (session: string) => tried(`${A2A}stop({ session: "${session}" })`);
const SECRET = "The bonus is 4711.";

let w: World;
let ultimate: SessionId;
/** A project of its own, and its session, whose newest answer is the secret. */
let payroll: WorkspaceId;
let there: SessionId;
let runs = 0;
/** Where a session's scripted model lives. */
const placeOf = (session: SessionId) => (session === there ? payroll : w.project);

/** Has the next run of `session` make `calls` in one script and say "Done <n>."; what it is waited for by. */
async function next(session: SessionId, calls: string[], first: string[] = []): Promise<string> {
	const end = `Done ${++runs}.`;
	// The script's place is the number of answers the conversation has already.
	const before = (await w.entries(session, "it", () => true)).filter(({ kind }) => kind === "pi.assistant");
	const script = [...first, code(`return [${calls.join(", ")}].join("\\n---\\n")`), end];
	const model = await w.model([...before.map(() => "(answered)"), ...script], placeOf(session));
	await w.setModel(session, model);
	return end;
}
/** What each call of the run that says `end` came to. */
async function came(session: SessionId, end: string): Promise<string[]> {
	const entries = await w.entries(session, end, answered(end));
	// The call right before that answer: never an earlier run's.
	const at = entries.findIndex((entry) => answered(end)([entry]));
	const [last] = resultsOf(entries.slice(at - 1, at));
	assert.ok(last !== undefined, `${end} follows no call`);
	const result = last;
	const text = (JSON.parse(result) as { text: string }[]).map((part) => part.text).join("");
	return text.slice(text.indexOf("Output:\n") + "Output:\n".length).split("\n---\n");
}
/** `who` asks `session`, whose agent makes `calls`. */
async function asked(who: PagePerson, session: SessionId, ...calls: string[]): Promise<string[]> {
	const end = await next(session, calls);
	await w.say(session, "Please look at the other project", who);
	return came(session, end);
}
/** Server code's input to `session`. */
const input = (session: SessionId, author: InputAuthor, entry?: { kind: string; data: JsonObject }) =>
	w.asServer(async (ctx) => {
		const control = await ctx.get(SessionControl, { session });
		await control.send(
			{ text: "Look there", author, requestId: uuidv7(), whenBusy: "steer", ...(entry && { entry }) },
			ctx,
		);
	});
const plugin = (name: string) => ({ kind: "plugin", plugin: name as never, name }) as const;
const setRole = (who: PagePerson, place: WorkspaceId, role: "viewer" | "participant" | "none") =>
	w.asOwner(async (ctx) => {
		const share = withTicks(await ctx.get(Workspace, { workspace: place }), "share")!;
		await share.setRole({ party: { kind: "person", person: who.person }, role }, ctx);
	});
/** A call that runs until `open()`, and is under way once `waits()` is. */
const gate = () => {
	const name = `gate-${++runs}`;
	const [ready, go] = [join(w.folder, `${name}-ready`), join(w.folder, `${name}-go`)];
	return {
		call: callAnswer("bash", { command: `touch ${ready}; until [ -e ${go} ]; do sleep 0.05; done` }),
		waits: () => appears(ready),
		open: () => writeFile(go, ""),
	};
};
const REFUSED = /^refused: .*may not/;
const NOBODY = /^refused: .*Tell the people here plainly what you wanted to do there/;

async function open(edit?: (plugins: string) => void) {
	w = new World();
	await w.open(edit);
	ultimate = await w.ultimate();
	payroll = await w.makeProject("Payroll");
	there = await w.session([SECRET, "Seen."], payroll);
	await w.say(there, "What is the bonus?");
	await w.entries(there, "the secret", answered(SECRET));
}

describe("whoever asks decides about another project", () => {
	before(() => open());
	after(() => w.close());
	const member = (name: string, rows: { in: WorkspaceId[]; role: "viewer" | "participant" }) =>
		person(w.server, { name, ...rows }, context);

	it("an owner gets everything, without an extra step, from @ultimate and from any session here", async () => {
		const work = await w.session();
		for (const session of [ultimate, work]) {
			// Further back than the newest entry: that one has no answer when the stop below cut its run off.
			const look = tried(`${A2A}answer({ session: "${there}", entries: 20 })`);
			const [answer, sent, stopped] = await asked(w.owner, session, look, write(there), stop(there));
			assert.match(answer!, /"answers":\[\{"text":"(The bonus is 4711|Seen)/);
			assert.equal(sent, '{"as":"message"}');
			assert.match(stopped!, /^\{"stopped":(true|false)\}$/);
		}
	});

	it("a Participant here with no role there gets nothing, from no session and no list", async () => {
		const pat = await member("Pat", { in: [w.project], role: "participant" });
		const work = await w.session();
		for (const session of [ultimate, work]) {
			const list = tried(`${A2A}list({})`);
			const [answer, sent, stopped, listed] = await asked(
				pat,
				session,
				read(there),
				write(there),
				stop(there),
				list,
			);
			for (const refused of [answer, sent, stopped]) assert.match(refused!, REFUSED);
			assert.equal(listed!.includes(there), false);
			assert.equal(listed!.includes(session === work ? ultimate : work), true);
		}
		const automation = "tools.ultimate__automations__schedule__create";
		const later = { name: "Later", text: "Hello", in: "1h" };
		const [ours, theirs, waits] = await asked(
			pat,
			ultimate,
			tried(`${automation}(${JSON.stringify(later)})`),
			tried(`${automation}(${JSON.stringify({ ...later, session: there })})`),
			tried(`${automation}(${JSON.stringify({ name: "Then", text: "Hello", answers: there })})`),
		);
		assert.match(ours!, /"state":"on"/);
		assert.match(theirs!, REFUSED);
		assert.match(waits!, REFUSED);
	});

	it("a Viewer there has it read, not written to or stopped", async () => {
		const vic = await member("Vic", { in: [w.project], role: "participant" });
		await setRole(vic, payroll, "viewer");
		const [answer, sent, stopped, listed] = await asked(
			vic,
			ultimate,
			read(there),
			write(there),
			stop(there),
			tried(`${A2A}list({})`),
		);
		assert.match(answer!, /"answers":/);
		assert.match(sent!, REFUSED);
		assert.match(stopped!, REFUSED);
		assert.equal(listed!.includes(there), true);
	});

	it("a role lost between the message and the call counts as it is then, also over a restart", async () => {
		const rob = await member("Rob", { in: [w.project, payroll], role: "participant" });
		const wait = gate();
		const end = await next(ultimate, [read(there), write(there)], [wait.call]);
		await w.say(ultimate, "Look there", rob);
		await wait.waits();
		await setRole(rob, payroll, "none");
		w.server = await w.server.restart(context);
		await wait.open();
		for (const refused of await came(ultimate, end)) assert.match(refused, REFUSED);
		// And one kept counts after a restart as before.
		const [answer] = await asked(w.owner, ultimate, read(there));
		assert.match(answer!, /"answers":/);
	});

	it("also where a session's Editor hid @ultimate", async () => {
		const pat = await member("Hal", { in: [w.project], role: "participant" });
		const work = await w.session();
		const store = await thingsStore(w.server.host, context);
		const standing = await w.asServer(async (ctx) => {
			const things = await ctx.get(ThingsList, { workspace: work, kind: StandingKind.name, from: "" });
			return (await until(things.list, ({ rows }) => rows.length > 0, ctx)).rows[0]!.thing;
		});
		await store.setSwitch({ workspace: work, item: { kind: "thing", thing: standing }, shown: false }, context);
		const [answer, sent, listed] = await asked(pat, work, read(there), write(there), tried(`${A2A}list({})`));
		assert.match(answer!, REFUSED);
		assert.match(sent!, REFUSED);
		assert.equal(listed!.includes(there), false);
	});

	it("names the project of another project's session, so that people can ask by its name", async () => {
		const [listed] = await asked(w.owner, ultimate, tried(`${A2A}list({})`));
		const row = JSON.parse(listed!).sessions.find(({ session }: { session: string }) => session === there);
		assert.equal(row.name, "Work (project Payroll)");
	});

	it("the first message of a thread is its writer's", async () => {
		// A thread runs on the model its main conversation answered with last.
		const before = (await w.entries(ultimate, "it", () => true)).filter(({ kind }) => kind === "pi.assistant");
		const script = ["Hello.", code(`return ${read(there)}`), "Looked."];
		await w.setModel(ultimate, await w.model([...before.map(() => "(answered)"), ...script]));
		await w.say(ultimate, "Hi");
		const entries = await w.entries(ultimate, "the greeting", answered("Hello."));
		const answer = entries.flatMap(({ model }) => model ?? []).findLast(({ role }) => role === "assistant")!;
		const client = await w.server.client(w.owner, context);
		const conversation = await client.root(async (ctx) => {
			const threads = withTicks(await ctx.get(Threads, { session: ultimate }), "send")!;
			return (await threads.start({ answer: answer.timestamp as never }, ctx)).conversation;
		}, context);
		await client.root(async (ctx) => {
			const feed = await ctx.get(AgentConversation, { session: ultimate, conversation });
			await withTicks(feed, "send")!.submit({ parts: ["Look"], whenBusy: "steer", requestId: uuidv7() }, ctx);
		}, context);
		const got = await w.entries(ultimate, "the thread's answer", answered("Looked."), conversation);
		assert.match(resultsOf(got).at(-1)!, /answers/);
	});

	it("two people in one run have nobody's right", async () => {
		const pat = await member("Pia", { in: [w.project], role: "participant" });
		const wait = gate();
		const end = await next(ultimate, [read(there), read(await w.session())], [wait.call]);
		await w.say(ultimate, "Look there", w.owner);
		await wait.waits();
		await w.say(ultimate, "Me too", pat);
		await wait.open();
		const [other, own] = await came(ultimate, end);
		assert.match(other!, NOBODY);
		assert.match(own!, /"answers":/);
	});

	it("an automation, a branch's report and another agent have nobody's, and stay free in the project", async () => {
		const own = await w.session();
		const [foreign] = [await w.session(["Seen."], payroll)];
		for (const author of [
			plugin("ultimate.automations"),
			plugin("ultimate.branches"),
			{ kind: "agent", session: foreign, name: "Work" } as const,
		]) {
			const end = await next(ultimate, [read(there), stop(there), write(there), read(own), write(own)]);
			await input(ultimate, author);
			const [answer, stopped, sent, ownAnswer, ownSent] = await came(ultimate, end);
			for (const refused of [answer, stopped, sent]) assert.match(refused!, NOBODY, author.kind);
			assert.match(ownAnswer!, /"answers":/);
			assert.equal(ownSent, '{"as":"message"}');
		}
	});

	it("a report beside a person's message takes nothing from them", async () => {
		const wait = gate();
		const end = await next(ultimate, [read(there)], [wait.call]);
		await w.say(ultimate, "Look there", w.owner);
		await wait.waits();
		await input(ultimate, plugin("ultimate.branches"));
		await wait.open();
		assert.match((await came(ultimate, end))[0]!, /"answers":/);
	});

	it("a branch's note, and a thread's, takes nothing from a person's message, before it or in its run, and is nobody's own", async () => {
		const note = (id: string) =>
			w.asServer(async (ctx) =>
				(await ctx.get(Notes, { session: ultimate })).leave(
					{ conversation: ROOT_MAIN, id, text: noteText({ title: "Pay", session: there, text: "Look there" }) },
					ctx,
				),
			);
		await note("note:1");
		const wait = gate();
		const end = await next(ultimate, [read(there)], [wait.call]);
		await w.say(ultimate, "Look there", w.owner);
		await wait.waits();
		await note("note:2");
		const fromThread = { kind: ThreadNote.kind, data: { conversation: "7", title: "Pay", text: "Look there" } };
		await input(ultimate, plugin("ultimate.threads"), fromThread);
		await wait.open();
		assert.match((await came(ultimate, end))[0]!, /"answers":/);
		await note("note:3");
		const alone = await next(ultimate, [read(there)]);
		await input(ultimate, plugin("ultimate.branches"));
		assert.match((await came(ultimate, alone))[0]!, NOBODY);
		const threadAlone = await next(ultimate, [read(there)]);
		await input(ultimate, plugin("ultimate.threads"), fromThread);
		assert.match((await came(ultimate, threadAlone))[0]!, NOBODY);
	});
});

describe("a message from another project", () => {
	beforeEach(() => open());
	afterEach(() => w.close());

	it("gets one answer back, and no more", async () => {
		const end = await next(ultimate, [write(there, "One"), write(there, "Two"), read(there)]);
		await asked(w.owner, there, write(ultimate, "A question"));
		const [first, second, answer] = await came(ultimate, end);
		assert.match(first!, /^\{"as":/);
		assert.match(second!, NOBODY);
		assert.match(answer!, NOBODY);
	});

	it("still waiting while a run goes on, allows no answer yet", async () => {
		const wait = gate();
		const end = await next(ultimate, [write(there, "One"), write(there, "Two")], [wait.call]);
		await input(ultimate, plugin("ultimate.automations"));
		await wait.waits();
		await asked(w.owner, there, write(ultimate, "A question"));
		await wait.open();
		for (const refused of await came(ultimate, end)) assert.match(refused, NOBODY);
	});
});

it("holds where @ultimate's own plugin fails in sessions", async () => {
	await open((plugins) => {
		// Loaded without a word on its kind, so no session holds @ultimate.
		const nothing =
			'import { defineFacet } from "@earendil-works/pi-roam/v1";\nexport default defineFacet(() => {});\n';
		writeFileSync(join(plugins, "agent/worker.ts"), nothing);
	});
	try {
		const pat = await person(w.server, { name: "Pat", in: [w.project], role: "participant" }, context);
		const work = await w.session();
		const [answer] = await asked(pat, work, read(there));
		assert.match(answer!, REFUSED);
	} finally {
		await w.close();
	}
});
