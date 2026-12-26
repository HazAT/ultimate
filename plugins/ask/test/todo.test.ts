// Who sees what an agent asks people to do, who may run its command, who reads and types into that terminal, and what the
// agent gets of it: on a real server with a real worker and real terminals.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	isChordError,
	type PiRoamPrincipal,
	type Reference,
	RequestInbox,
	type SessionId,
	SessionRequestWrites,
	until,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, reachMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, ids, type PagePerson, person, within } from "@earendil-works/pi-roam/v1/testing";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { answered, appears, runs, World } from "../../crew/test/world.ts";
import { ToDos } from "../contract.server.ts";
import { Todo, TodoEndEntry, type TodoId, type TodoState, type TodoView } from "../todo.ts";
import { Todos } from "../todo-own.ts";

const SIZE = { cols: 80, rows: 24 };
const SECRET = "correct horse";
/** Asks for something hidden and shows it all the same, as a careless program does; `ran` counts its runs. */
const COMMAND = `echo x >>ran; read -rsp 'Password: ' p; echo "it was $p"; exit 3`;

let w: World;
let session: SessionId;
let editor: PagePerson;
let other: PagePerson;
let participant: PagePerson;
let viewer: PagePerson;
let outsider: PagePerson;

const as = <T>(principal: PiRoamPrincipal, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>) =>
	w.server.host.root(fn, context, { principal });
const held = <T>(
	who: PiRoamPrincipal,
	todo: TodoId,
	fn: (ref: Reference<typeof Todo>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
) => as(who, async (ctx) => fn(await ctx.get(Todo, { session, todo }), ctx));
const view = (
	who: PiRoamPrincipal,
	todo: TodoId,
	done: (state: TodoState) => boolean = () => true,
): Promise<TodoView> =>
	held(who, todo, (ref, ctx) => until(ref.view, ({ state }) => done(state), within("the to-do", ctx)));
const refused = (doing: Promise<unknown>) => assert.rejects(doing, (error) => isChordError(error, "forbidden"));
/** Presses Run on the card as `who` sees it, or saw it. */
const run = (who: PiRoamPrincipal, todo: TodoId, seen?: { machine: string; folder: string }) =>
	held(who, todo, async (ref, ctx) => {
		const { machine, folder } = seen ?? ref.view.value.run!;
		return ref.run({ ...SIZE, machine, folder }, ctx);
	});
const archive = () =>
	as(w.owner, async (ctx) => {
		const move = withTicks(await ctx.get(Workspace, { workspace: w.project }), "move")!;
		await move.archiveWorkspace({ workspace: session, archived: true }, ctx);
	});
const words = (entries: readonly EntryRecord[]) => JSON.stringify(entries);
const inbox = (who: PagePerson) =>
	as(who, async (ctx) => (await (await ctx.get(RequestInbox, {})).actionablePage({ limit: 10 }, ctx)).rows.length);

/** Has the session's agent ask `to` to do something. */
async function ask(args: object, to = [editor, other]): Promise<TodoId> {
	const asking = { title: "Sign in", why: "I can't.", ...args, to: to.map(({ person }) => person) };
	await w.setModel(session, await w.model([callAnswer("ask_to_do", asking), "I go on.", "Understood."]));
	await w.say(session, "Go");
	const found = (entries: readonly EntryRecord[]) =>
		entries
			.flatMap(({ model }) => model ?? [])
			.flatMap((m) => (m.role === "toolResult" && m.toolName === "ask_to_do" ? [m] : []));
	const [result] = found(await w.entries(session, "the to-do", (now) => found(now).length > 0));
	assert.equal(result!.isError, false, JSON.stringify(result!.content));
	return (result!.details as { todo: TodoId }).todo;
}
/** What the agents of `from` read of it. */
const look = (todo: TodoId, from = session) =>
	as(
		{ kind: "worker", session: from },
		async (ctx) => (await (await ctx.get(Todos, { session: from })).look({ todo }, ctx)).text,
	);
/** All that `who` reads of the terminal until it shows `text`. */
const shows = (who: PagePerson, todo: TodoId, text: string) =>
	held(who, todo, async (ref, ctx) => {
		let shown = "";
		for (let from = 0; !shown.includes(text); ) {
			const read = await ref.read({ from }, within(text, ctx)).catch((error) => {
				if (!isChordError(error, "unavailable")) throw error;
			});
			if (read === undefined) await new Promise((next) => setTimeout(next, 50));
			else {
				shown += Buffer.from(read.bytes).toString();
				from = read.from + read.bytes.length;
				if (read.ended) break;
			}
		}
		assert.match(shown, new RegExp(text));
	});

beforeEach(async () => {
	w = new World();
	await w.open();
	session = await w.session();
	const member = (name: string, role: "viewer" | "participant" | "editor") =>
		person(w.server, { name, in: [w.project], role }, context);
	editor = await member("Ed", "editor");
	other = await member("Otto", "editor");
	participant = await member("Pam", "participant");
	viewer = await member("Vic", "viewer");
	outsider = await person(w.server, { name: "Out", in: [await w.makeProject("Elsewhere")], role: "editor" }, context);
});
afterEach(async () => {
	// A session that goes takes its terminals along: nothing stays on this machine.
	const kept = () =>
		w.asServer(async (ctx) => {
			const things = await ctx.get(Things, {});
			const machines = (await w.server.host.registry(MachineConnections, context)).value;
			const at = await reachMachine(things, machines, w.project, w.machine, ctx);
			return (await at!.terminals!.list(`ultimate.ask.todo:${await things.pi({}, ctx)}`)).length;
		});
	await archive();
	await as(w.owner, async (ctx) => {
		const move = withTicks(await ctx.get(Workspace, { workspace: w.project }), "move")!;
		await move.removeWorkspace({ workspace: session }, ctx);
	});
	for (let tries = 0; (await kept()) > 0; tries++) {
		assert.ok(tries < 100, "a terminal stays on the machine");
		await new Promise((next) => setTimeout(next, 100));
	}
	await w.close();
});

describe("a command somebody has to run", () => {
	it("runs once, for the first who presses, and shows its terminal to them alone", async () => {
		const todo = await ask({ command: COMMAND, sees: "ending" });
		const ran = join(w.folder, "ran");
		assert.deepEqual(
			[await inbox(editor), await inbox(other), await inbox(participant), await inbox(w.owner)],
			[1, 1, 0, 0],
		);
		for (const who of [editor, other, participant, viewer, w.owner]) {
			const seen = await view(who, todo);
			const asked = who === editor || who === other;
			assert.deepEqual([seen.run?.command, seen.mayRun, seen.mayEnd, seen.mine], [COMMAND, asked, asked, false]);
		}
		await refused(view(outsider, todo));
		await refused(view({ kind: "worker", session }, todo));
		for (const who of [participant, viewer, w.owner]) {
			await refused(run(who, todo));
			await refused(held(who, todo, (ref, ctx) => ref.done({}, ctx)));
			await refused(held(who, todo, (ref, ctx) => ref.dismiss({}, ctx)));
		}
		await refused(held(editor, todo, (ref, ctx) => ref.read({ from: 0 }, ctx)));
		assert.equal(existsSync(ran), false);

		const pressed = await Promise.all([run(editor, todo), run(other, todo), run(editor, todo)]);
		const { state } = await view(viewer, todo, ({ kind }) => kind === "running");
		assert.ok(state.kind === "running");
		const [first, second] = state.person === editor.person ? [editor, other] : [other, editor];
		assert.equal(pressed.filter(({ yours }) => yours).length, first === editor ? 2 : 1);
		await appears(ran);
		assert.deepEqual([await run(second, todo), await run(first, todo)], [{ yours: false }, { yours: true }]);
		await shows(first, todo, "Password: ");
		for (const who of [second, participant, viewer, w.owner]) {
			assert.equal((await view(who, todo)).mine, false);
			await refused(held(who, todo, (ref, ctx) => ref.read({ from: 0 }, ctx)));
			await refused(held(who, todo, (ref, ctx) => ref.type({ keys: "x" }, ctx)));
			await refused(held(who, todo, (ref, ctx) => ref.resize(SIZE, ctx)));
			await refused(held(who, todo, (ref, ctx) => ref.stop({}, ctx)));
		}

		await held(first, todo, (ref, ctx) => ref.type({ keys: `${SECRET}\r` }, ctx));
		await shows(first, todo, `it was ${SECRET}`);
		assert.doesNotMatch(await look(todo), new RegExp(`${SECRET}|Password`));
		const ended = (await view(viewer, todo, ({ kind }) => kind === "ran")).state;
		assert.deepEqual(ended.kind === "ran" && [ended.name, ended.exitCode, ended.stopped], [first.name, 3, false]);
		const entries = await w.entries(session, "the end", answered("Understood."));
		assert.match(words(entries), /it failed \(exit code 3\)/);
		assert.doesNotMatch(words(entries), new RegExp(SECRET));
		assert.equal(entries.filter(({ kind }) => kind === TodoEndEntry.kind).length, 1);
		assert.equal(readFileSync(ran, "utf8"), "x\n");
		await refused(held(second, todo, (ref, ctx) => ref.read({ from: 0 }, ctx)));
		assert.deepEqual([await inbox(editor), await inbox(other)], [0, 0]);
	});

	it("shows its terminal to its own agents while it runs, never what is typed hidden, and tells them of its end", async () => {
		const todo = await ask({ command: "printf 'one\\n'; read -rsp 'Password: ' p; echo; echo two; sleep 600" });
		assert.match(await look(todo), /Nobody pressed Run/);
		await run(editor, todo);
		await shows(editor, todo, "Password: ");
		assert.match(await look(todo), /Ed runs it since .*\n.*\n\none\nPassword:$/);
		await held(editor, todo, (ref, ctx) => ref.type({ keys: `${SECRET}\r` }, ctx));
		await shows(editor, todo, "two");
		assert.match(await look(todo), /\none\nPassword:\ntwo$/);
		const elsewhere = await w.session();
		await assert.rejects(look(todo, elsewhere), (error) => isChordError(error, "invalid"));
		await refused(as(editor, (ctx) => ctx.get(Todos, { session })));
		await held(editor, todo, (ref, ctx) => ref.stop({}, ctx));
		const text = words(await w.entries(session, "the end", answered("Understood.")));
		assert.match(text, /Ed ran it, and it was ended before it was through/);
		assert.match(text, /one\\nPassword:\\ntwo/);
		assert.doesNotMatch(text, new RegExp(SECRET));
		assert.match(await look(todo), /ended before it was through.*\n(.*\n)*two$/);
	});

	it("asks in the place the card shows, and is stored once", async () => {
		const at = join(w.folder, "at");
		mkdirSync(at);
		const run_ = { command: "pwd >>../where", machine: w.machine as never, folder: at, sees: "ending" as const };
		const asking = (title: string) =>
			as({ kind: "worker", session }, async (ctx) =>
				(await ctx.get(Todos, { session })).ask(
					{ conversation: ROOT_MAIN, call: "7", title, why: "w", run: run_, to: [editor.person] },
					ctx,
				),
			);
		const [one, two] = await Promise.all([asking("one"), asking("two")]);
		assert.equal(one.todo, two.todo);
		const { todo } = one;
		// Another folder stands there by now: it shows, and nothing ran.
		mkdirSync(join(w.folder, "elsewhere"));
		rmSync(at, { recursive: true });
		symlinkSync("elsewhere", at);
		await run(editor, todo);
		const moved = await held(editor, todo, (ref, ctx) =>
			until(ref.view, ({ state }) => state.kind === "open" && state.moved === true, within("it moved", ctx)),
		);
		assert.equal(moved.run?.folder, join(w.folder, "elsewhere"));
		assert.equal(existsSync(join(w.folder, "where")), false);
		// Somebody's card may still show the old place.
		assert.deepEqual(await run(editor, todo, { ...moved.run!, folder: at }), { yours: false });
		await run(editor, todo);
		await view(viewer, todo, ({ kind }) => kind === "ran");
		assert.equal(readFileSync(join(w.folder, "where"), "utf8"), `${join(w.folder, "elsewhere")}\n`);
	});

	it("ends with its session, also once the agent took it back", async () => {
		const todo = await ask({ command: "echo $$ >pid; exec sleep 600", sees: "ending" });
		await run(editor, todo);
		await appears(join(w.folder, "pid"));
		await as({ kind: "worker", session }, async (ctx) =>
			(await ctx.get(SessionRequestWrites, { session })).withdraw({ request: todo }, ctx),
		);
		const pid = Number(readFileSync(join(w.folder, "pid"), "utf8"));
		assert.equal((await view(viewer, todo)).state.kind, "running");
		assert.ok(runs(pid));
		await archive();
		while (runs(pid)) await new Promise((next) => setTimeout(next, 50));
	});

	it("gives nobody a terminal who lost the right to one, and asks nobody who has none", async () => {
		const todo = await ask({ command: "read -r x", sees: "ending" });
		await run(editor, todo);
		await shows(editor, todo, "").catch(() => {});
		await view(viewer, todo, ({ kind }) => kind === "running");
		await as(w.owner, async (ctx) => {
			const share = withTicks(await ctx.get(Workspace, { workspace: w.project }), "share")!;
			await share.setRole({ party: { kind: "person", person: editor.person }, role: "viewer" }, ctx);
		});
		await held(editor, todo, (ref, ctx) => until(ref.view, ({ mine }) => !mine, within("the right gone", ctx)));
		await refused(held(editor, todo, (ref, ctx) => ref.type({ keys: "\r" }, ctx)));
		const machine = w.machine;
		const run_ = { command: "true", machine: machine as never, folder: w.folder, sees: "ending" as const };
		const asking = (to: PagePerson, command = "true") =>
			as({ kind: "worker", session }, async (ctx) =>
				(await ctx.get(Todos, { session })).ask(
					{ conversation: ROOT_MAIN, call: "c", title: "t", why: "w", run: { ...run_, command }, to: [to.person] },
					ctx,
				),
			);
		await assert.rejects(asking(participant), (error) => isChordError(error, "invalid"));
		// A plugin asks no Editor either who may not use that machine.
		const party = { kind: "person", person: other.person } as const;
		const share = (role: "none" | "editor") =>
			as(w.owner, async (ctx) =>
				withTicks(await ctx.get(Workspace, { workspace: w.project }), "share")!.setRole(
					{ party, role, thing: machine as never },
					ctx,
				),
			);
		const wanted = { title: "t", why: "w", command: "true", machine: machine as never, folder: w.folder };
		const plugin = () =>
			w.asServer(async (ctx) =>
				(await ctx.get(ToDos, {})).ask({ session, call: "plugin", ...wanted, to: other.person }, ctx),
			);
		await share("none");
		await refused(plugin());
		await share("editor");
		await plugin();
		// What a person reads has to be what runs.
		await assert.rejects(asking(other, "echo a\u202Eb"), /doesn't show/);
		await assert.rejects(asking(other, "echo a\rb"), /doesn't show/);
		await assert.rejects(asking(other, "echo a\u00A0b"), /doesn't show/);
		// Another session's agents ask nobody here.
		const elsewhere = await w.session();
		await refused(as({ kind: "worker", session: elsewhere }, (ctx) => ctx.get(Todos, { session })));
	});
});

describe("something to do without a command", () => {
	it("waits until somebody asked says that it is done", async () => {
		const todo = await ask({}, [participant]);
		await refused(held(editor, todo, (ref, ctx) => ref.done({}, ctx)));
		await held(participant, todo, (ref, ctx) => ref.done({}, ctx));
		assert.match(words(await w.entries(session, "the end", answered("Understood."))), /Pam says this is done/);
		assert.equal(await inbox(participant), 0);
	});
});

describe("a message for another chat", () => {
	const message = "Look at the settings of this project, please.";
	let calls = 100;
	const asking = (from: SessionId, chat: string, to?: PagePerson[], text = message) =>
		as({ kind: "worker", session: from }, async (ctx) =>
			(await ctx.get(Todos, { session: from })).ask(
				{
					conversation: ROOT_MAIN,
					call: String(++calls),
					title: "Ask there",
					why: "w",
					message: { text, chat },
					...(to === undefined ? {} : { to: to.map(({ person }) => person) }),
				},
				ctx,
			),
		);
	const seen = async (who: PagePerson, todo: TodoId) => (await view(who, todo)).message;

	it("ends once somebody who was asked says it there themselves, changed or not", async () => {
		const chat = await w.session(["Looked.", "Looked.", "Looked.", "Looked."]);
		const todo = await ask({ message, chat });
		assert.deepEqual(await seen(editor, todo), { text: message, chat });
		// Who only reads it isn't told which chat that is.
		for (const who of [viewer, participant, w.owner])
			assert.deepEqual(await seen(who, todo), { text: message, chat: null });
		const elsewhere = await w.session();
		await w.say(elsewhere, message, editor);
		await w.say(chat, message, participant);
		await w.say(chat, "How do the settings of this project look?", editor);
		const heard = (count: number) => (entries: readonly EntryRecord[]) =>
			entries.filter(({ kind }) => kind === "pi.assistant").length >= count;
		await w.entries(chat, "an answer", heard(1));
		await w.entries(elsewhere, "an answer", heard(1));
		assert.equal((await view(editor, todo)).state.kind, "open");
		await w.say(chat, "Look at the settings of this project today, please.", editor);
		const { state } = await view(viewer, todo, ({ kind }) => kind === "sent");
		assert.deepEqual(state.kind === "sent" && [state.name, state.changed], ["Ed", true]);
		const text = words(await w.entries(session, "the end", answered("Understood.")));
		assert.match(text, /Ed sent it to that chat, in words they changed/);
		assert.doesNotMatch(text, /today, please/);
		assert.deepEqual([await inbox(editor), await inbox(other)], [0, 0]);
	});

	it("goes to no chat they can't write in, and says so in the same words whatever it is", async () => {
		const chat = await w.session();
		const closed = await w.session([], await w.makeProject("Secret"));
		const archived = await w.session();
		await w.say(archived, "Hello");
		await w.entries(archived, "an answer", answered("Seen."));
		await as(w.owner, async (ctx) => {
			const move = withTicks(await ctx.get(Workspace, { workspace: w.project }), "move")!;
			await move.archiveWorkspace({ workspace: archived, archived: true }, ctx);
		});
		const why = async (doing: Promise<unknown>) => {
			const error = await doing.then(
				() => assert.fail("it was asked"),
				(error) => error as Error,
			);
			assert.ok(isChordError(error, "invalid"), String(error));
			return error.message;
		};
		const none = await why(asking(session, "@ultimate", [editor]));
		assert.match(none, /no such chat/);
		for (const [to, who] of [
			[closed, editor],
			[archived, editor],
			[ids.session("nowhere"), editor],
			["Secret", editor],
			["global", editor],
			[chat, viewer],
		] as const)
			assert.equal(await why(asking(session, to, [who])), none);
		assert.equal(await why(asking(session, chat, [editor, outsider])), none);
		assert.match(await why(asking(session, session, [editor])), /this very chat/);
		assert.match(await why(asking(session, chat, [editor], "a\u202Eb")), /doesn't show/);
		// Nobody but the chat's own worker says what was said there.
		const said = { said: [{ person: editor.person, text: message }] };
		await refused(
			as({ kind: "worker", session }, async (ctx) => (await ctx.get(Todos, { session: chat })).said(said, ctx)),
		);
		const { to } = await asking(session, await w.ultimate(), [editor]);
		assert.deepEqual(to, ["Ed"]);
		assert.deepEqual((await asking(session, "@ultimate", [other])).to, ["Otto"]);
	});
});
