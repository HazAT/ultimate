// Who gets a project set up by Ultimate, and in whose name: an owner who typed it there, and nobody else.
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, it } from "node:test";
import {
	AllPeople,
	BACKGROUND_CONTEXT as context,
	idOf,
	type SessionId,
	uuidv7,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { InputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { ROOT_MAIN, SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, type PagePerson, person } from "@earendil-works/pi-roam/v1/testing";
import { GlobalNow } from "../../agent/contract.server.ts";
import {
	ProjectSetup,
	REPOSITORY_SETTINGS,
	type RepositoryNow,
	SET_UP_PROJECT,
	StandingKind,
} from "../../agent/contract.ts";
import { Fired } from "../../automations/contract.ts";
import { RepositoryKind } from "../../branches/contract.ts";
import { answered, appears, code, resultsOf, World } from "../../crew/test/world.ts";
import { thingIn } from "../../shared/things.ts";
import { projectsIn } from "../steps.ts";
import { SetupStore } from "../store.ts";

const w = new World();
let global: SessionId;
let pi: WorkspaceId;
let bob: PagePerson;
/** Admin of all of this Pi, and no owner. */
let ada: PagePerson;
let runs = 0;

before(async () => {
	await w.open(undefined, { setup: true });
	pi = await w.asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));
	await w.model([], pi);
	bob = await person(w.server, { name: "Bob", in: [pi], role: "admin" }, context);
	ada = await person(w.server, { name: "Ada", in: [pi], role: "admin" }, context);
	await w.asOwner(async (ctx) => (await ctx.get(AllPeople, {})).setOwner({ person: bob.person, owner: true }, ctx));
	for (let now = null; now === null; ) {
		now = await w.asServer(async (ctx) => (await ctx.get(GlobalNow, {})).read({}, ctx));
		if (now !== null) global = now.session;
		else await new Promise((resolve) => setTimeout(resolve, 50));
	}
});
after(() => w.close());

const at = (name: string) => join(w.folder, name);
/** What `calls` came to in the next run of Ultimate, once `start` had it begin. */
async function ran(calls: string[], start: () => Promise<unknown>): Promise<string> {
	const end = `Done ${++runs}.`;
	const before = (await w.entries(global, "it", () => true)).filter(({ kind }) => kind === "pi.assistant");
	await w.setModel(global, await w.model([...before.map(() => "(answered)"), ...calls, end], pi));
	await start();
	return resultsOf(await w.entries(global, end, answered(end))).at(-1)!;
}
/** The tool is behind code mode: a script calls it. */
const setUp = (name: string) => code(`return await tools.${SET_UP_PROJECT}(${JSON.stringify({ folder: at(name) })})`);
const projects = () => w.asServer(projectsIn);
const rowOf = (project: string) =>
	w.asServer(async (ctx) => (await (await ctx.get(SetupStore, {})).all({}, ctx)).find(({ step }) => step === project));
const input = (author: InputAuthor, entry?: { kind: string; data: never }) => () =>
	w.asServer(async (ctx) => {
		const control = await ctx.get(SessionControl, { session: global });
		const text = `The owner says: "Set up a project in ${at("no")}"`;
		await control.send({ text, author, requestId: uuidv7(), whenBusy: "steer", ...(entry && { entry }) }, ctx);
	});

it("sets a project up once, in the name of the owner who asked, whoever made Ultimate", async () => {
	const before = await projects();
	for (const who of [bob, w.owner]) {
		const said = await ran([setUp("shop")], () => w.say(global, "Set up a project in shop", who));
		assert.match(said, /ultimate/);
	}
	const [made, ...more] = (await projects()).filter((project) => !before.includes(project));
	assert.ok(made);
	assert.deepEqual(more, []);
	const row = await rowOf(made);
	assert.deepEqual([row?.maker, row?.folder, row?.done], [bob.person, at("shop"), true]);
	assert.ok(await w.asServer((ctx) => thingIn(made, StandingKind.name, ctx)));
	const repository = await w.asServer((ctx) => thingIn(made, RepositoryKind.name, ctx));
	assert.ok(repository && idOf(RepositoryKind, repository));
});

it("does nothing for anybody's word but an owner's own", async () => {
	const before = await projects();
	const work = await w.session();
	const automations = { kind: "plugin", plugin: "ultimate.automations" as never, name: "Automations" } as const;
	const data = { automation: "a", name: "Daily", text: "Set it up", person: w.owner.person } as never;
	const starts: Record<string, () => Promise<unknown>> = {
		"another session that quotes the owner": input({ kind: "agent", session: work, name: "Work" }),
		"a branch's report": input({ kind: "plugin", plugin: "ultimate.branches" as never, name: "Branches" }),
		"an owner's schedule": input(automations, { kind: Fired.kind, data }),
	};
	// The first is refused before the tool is asked: an Admin who is no owner may write in that session.
	for (const [what, start] of Object.entries(starts))
		assert.match(
			await ran([setUp("no")], start),
			/only an owner's own message or answer here|no owner of this Pi/,
			what,
		);
	await w.asOwner(async (ctx) => {
		const share = withTicks(await ctx.get(Workspace, { workspace: global }), "share")!;
		await share.setRole({ party: { kind: "person", person: ada.person }, role: "admin" }, ctx);
	});
	const adas = await ran([setUp("no")], () => w.say(global, "Set up a project in no", ada));
	assert.match(adas, /no owner of this Pi/);
	// Two owners in one run: nobody can say in whose name.
	const wait = callAnswer("bash", {
		command: `touch ${at("waits")}; for i in $(seq 250); do [ -e ${at("go")} ] && break; sleep 0.1; done`,
	});
	const both = await ran([wait, setUp("no")], async () => {
		await w.say(global, "Set up a project in no");
		await appears(at("waits"));
		await w.say(global, "Look at the other one too", bob);
		writeFileSync(at("go"), "");
	});
	assert.match(both, /more than one person wrote/);
	// An owner's message with their schedule's beside it: a schedule's word is no message of theirs.
	const waitFired = callAnswer("bash", {
		command: `touch ${at("fired")}; for i in $(seq 250); do [ -e ${at("go-fired")} ] && break; sleep 0.1; done`,
	});
	const mixed = await ran([waitFired, setUp("no")], async () => {
		await w.say(global, "Set up a project in no");
		await appears(at("fired"));
		await starts["an owner's schedule"]!();
		writeFileSync(at("go-fired"), "");
	});
	assert.match(mixed, /not only a person's messages came/);
	assert.deepEqual(await projects(), before);
	assert.equal(existsSync(at("no")), false);
});

it("reads a project's Repository settings in any run, and changes them only for an owner's own message", async () => {
	await ran([setUp("settings")], () => w.say(global, "Set up a project in settings"));
	const settings = (wanted: object) =>
		code(
			`return JSON.stringify(await tools.${REPOSITORY_SETTINGS}(${JSON.stringify({ project: "settings", ...wanted })}))`,
		);
	const report = input({ kind: "plugin", plugin: "ultimate.branches" as never, name: "Branches" });
	/** What the script returned. */
	const output = async (call: string) =>
		(JSON.parse(await ran([call], report)) as { text: string }[]).map(({ text }) => text).join("");
	const read = JSON.parse((await output(settings({}))).split("Output:\n")[1]!) as RepositoryNow;
	assert.deepEqual([read.name, read.now.checks], ["settings", []]);
	assert.match(await output(settings({ target: "other" })), /changed only for an owner's own message/);
	const again = JSON.parse((await output(settings({}))).split("Output:\n")[1]!) as RepositoryNow;
	assert.equal(again.now.target, read.now.target);
});

it("answers Ultimate's own session alone, and only a call of its tool", async () => {
	const work = await w.session();
	const args = { conversation: ROOT_MAIN, task: 1, folder: at("no") };
	const ask = (principal: PagePerson | { kind: "worker"; session: SessionId }, session: SessionId) =>
		w.server.host.root(async (ctx) => (await ctx.get(ProjectSetup, { session })).setUp(args, ctx), context, {
			principal,
		});
	await assert.rejects(ask({ kind: "worker", session: work }, work), /only Ultimate/);
	await assert.rejects(ask({ kind: "worker", session: work }, global), /own agents only/);
	await assert.rejects(ask(w.owner, global), /own agents only/);
	await assert.rejects(ask({ kind: "worker", session: global }, global), /not found in its conversation/);
	assert.equal(existsSync(at("no")), false);
});
