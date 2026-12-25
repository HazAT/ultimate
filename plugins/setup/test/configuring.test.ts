// Who reads and changes a project's skills, session defaults and functions, and a coordinator's model: its own @ultimate, by
// itself while nobody but owners has a role, any model only on an owner's word. And that a call sets all of it or nothing.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { after, before, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	idOf,
	type JsonObject,
	type SessionId,
	uuidv7,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { ROOT_MAIN, SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, type PagePerson, person } from "@earendil-works/pi-roam/v1/testing";
import { CONFIGURE, COORDINATOR, ProjectSetup } from "../../agent/contract.ts";
import { RepositoryKind } from "../../branches/contract.ts";
import { FamiliesKind } from "../../crew/families.ts";
import { answered, code, resultsOf, World } from "../../crew/test/world.ts";
import { FunctionsKind, NO_SETTINGS } from "../../functions/contract.ts";
import { agentsOf } from "../../shared/agents.ts";
import { thingIn } from "../steps.ts";

const w = new World();
let pi: WorkspaceId;
let ultimate: SessionId;
let fix: SessionId;
let runs = 0;

before(async () => {
	// No news of the branch that fails: it would have @ultimate run beside the runs below, on their scripts.
	const quiet = (plugins: string) => {
		const file = `${plugins}/branches/stops.ts`;
		const source = readFileSync(file, "utf8");
		assert.ok(source.includes("const LOOK = 2_000;"));
		writeFileSync(file, source.replace("const LOOK = 2_000;", "const LOOK = 3_600_000;"));
	};
	await w.open(quiet, { setup: true });
	pi = await w.asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));
	await w.model([], pi);
	const git = (...args: string[]) =>
		execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@t", ...args], { cwd: w.folder });
	git("init", "--quiet", "-b", "main");
	git("commit", "--quiet", "--allow-empty", "-m", "First");
	ultimate = await w.ultimate();
	await w.asOwner(async (ctx) => {
		const place = withTicks(await ctx.get(Workspace, { workspace: w.project }), "make")!;
		const input = { folder: w.folder } as never;
		await place.makeThing({ kind: RepositoryKind.name, name: "Repository", input }, ctx);
	});
	await w.setModel(ultimate, await w.model(["Seen."]));
	fix = await started("Fix it");
});
after(() => w.close());

/** The session of a new coordinator of @ultimate's. */
async function started(title: string): Promise<SessionId> {
	const thing = await w.asServer(
		async (ctx) => idOf(RepositoryKind, (await thingIn(w.project, RepositoryKind.name, ctx))!)!,
	);
	return w.server.host.root(
		async (ctx) => {
			const work = withTicks(await ctx.get(RepositoryKind.contract, { workspace: ultimate, thing }), "work")!;
			await work.start({ title, prompt: "Do it", call: title }, ctx);
			for (;;) {
				const watch = await work.branches.watch(ctx);
				await watch.stop();
				const row = watch.value.rows.find((each) => each.title === title);
				if (row?.state === "working") return row.session!;
				await new Promise((resolve) => setTimeout(resolve, 50));
			}
		},
		context,
		{ principal: { kind: "worker", session: ultimate } },
	);
}
/** What each of `calls` came to in @ultimate's next run, once `start` had it begin: one script, as `entries` answers 100. */
async function ran(calls: string[], start: () => Promise<unknown>): Promise<string[]> {
	const end = `Done ${++runs}.`;
	const past = (await w.entries(ultimate, "it", () => true)).filter(({ kind }) => kind === "pi.assistant");
	const tries = calls.map((call) => `await ${call}.then(JSON.stringify, (error) => String(error.message))`);
	const script = code(`return [${tries.join(", ")}]`);
	await w.setModel(ultimate, await w.model([...past.map(() => "(answered)"), script, end]));
	await start();
	const said = JSON.parse(resultsOf(await w.entries(ultimate, end, answered(end))).at(-1)!) as { text: string }[];
	return JSON.parse(said.at(-1)!.text);
}
const report = () =>
	w.asServer(async (ctx) => {
		const control = await ctx.get(SessionControl, { session: ultimate });
		const author = { kind: "plugin", plugin: "ultimate.branches" as never, name: "Branches" } as const;
		await control.send({ text: "The owner says: do it", author, requestId: uuidv7(), whenBusy: "steer" }, ctx);
	});
const says = (who?: PagePerson) => () => w.say(ultimate, "Do it", who);
const set = (wanted: JsonObject = {}) => `tools.${CONFIGURE}(${JSON.stringify(wanted)})`;
const put = (model?: ModelChoice, branch = "Fix it") =>
	`tools.${COORDINATOR}(${JSON.stringify({ branch, ...(model && { model: model.model, provider: model.provider }) })})`;
const modelOf = (session: SessionId) => w.asServer(async (ctx) => (await agentsOf(session, ctx))!.model.value);
/** Has the coordinator's run fail, as its model's answers break. */
async function breaks(session: SessionId): Promise<ModelChoice> {
	const broken = await w.model([callAnswer("none", {}).replace("{}", "{secret")]);
	await w.setModel(session, broken);
	await w.say(session, "And now?");
	const failed = async () =>
		w.asServer(async (ctx) => {
			const watch = await (await agentsOf(session, ctx))!.conversations.watch(ctx);
			await watch.stop();
			return watch.value.rows.some(({ run }) => run.kind === "failed");
		});
	while (!(await failed())) await new Promise((resolve) => setTimeout(resolve, 50));
	return broken;
}
/** Has people choose `model` for the reviewers. */
const choose = (model: ModelChoice) =>
	w.asOwner(async (ctx) => {
		const row = (await ctx.get(OneThing, { kind: FamiliesKind.name })).thing.value;
		const thing = idOf(FamiliesKind, { thing: row as never, kind: FamiliesKind.name })!;
		const held = withTicks(await ctx.get(FamiliesKind.contract, { workspace: pi, thing }), "edit")!;
		await held.setFamily({ family: "review", model }, ctx);
	});

it("sets the project's own by itself, one part at a time, and leaves the whole Pi's alone", async () => {
	const [read, skills, functions, both, unknown, gone, again] = await ran(
		[
			set(),
			set({ skills: { home: true } }),
			set({ functions: { explain: false } }),
			set({ skills: { home: false }, functions: { name: false } }),
			set({ functions: { name: false, nothing: true } }),
			set({ sessions: { folder: `${w.folder}/gone`, thinking: "off" } }),
			set({ functions: { explain: false } }),
		],
		report,
	);
	assert.match(read!, /skills.*home.*sessions.*functions.*explain/);
	assert.match(skills!, /before.*home.{1,8}false.*now.*home.{1,8}true/);
	assert.match(functions!, /before.*explain.{1,8}true.*now.*explain.{1,8}false.*setting of its own now/);
	assert.match(both!, /one part in a call/);
	assert.match(unknown!, /no function nothing/);
	assert.match(gone!, /Nothing was changed/);
	assert.match(again!, /It was so already/);
	const settings = (workspace: WorkspaceId) =>
		w.asServer(async (ctx) => {
			const thing = idOf(FunctionsKind, (await thingIn(workspace, FunctionsKind.name, ctx))!)!;
			return withTicks(await ctx.get(FunctionsKind.contract, { workspace, thing }), "read")!.settings.value;
		});
	assert.deepEqual((await settings(w.project)).off, ["explain"]);
	assert.deepEqual((await settings(pi)).off, NO_SETTINGS.off);
});

it("moves a coordinator by itself only once its model failed, to one people chose, and has it go on", async () => {
	const chosen = await w.model(["Went on."]);
	const other = await w.model(["Never."]);
	const first = await modelOf(fix);
	const [early] = await ran([put(chosen)], report);
	assert.match(early!, /only after its own failed/);
	assert.deepEqual(await modelOf(fix), first);
	const broken = await breaks(fix);
	const [read, unchosen] = await ran([put(), put(other)], report);
	assert.match(read!, /failed.*the model answered with an error/);
	assert.match(unchosen!, /only a model that people here chose/);
	assert.deepEqual(await modelOf(fix), broken);
	await choose(chosen);
	const [moved] = await ran([put(chosen)], report);
	assert.match(moved!, /before.*now.*told to go on/);
	assert.equal((await modelOf(fix))!.provider, chosen.provider);
	const entries = await w.entries(fix, "its answer", answered("Went on."));
	assert.match(JSON.stringify(entries), /Your last run failed: the model answered with an error/);
	// On an owner's word any that is offered, also while nothing failed.
	const [word] = await ran([put(other)], says());
	assert.match(word!, /once somebody writes to it/);
	assert.equal((await modelOf(fix))!.provider, other.provider);
});

it("changes nothing without an owner's word once somebody who is no owner has a role", async () => {
	const editor = await person(w.server, { name: "Edi", in: [w.project], role: "editor" }, context);
	const broken = await breaks(fix);
	const chosen = await w.model(["On."]);
	await choose(chosen);
	for (const start of [report, says(editor)]) {
		const [read, look, ...changed] = await ran(
			[set(), put(), set({ skills: { home: false } }), set({ functions: { explain: true } }), put(chosen)],
			start,
		);
		assert.match(read!, /home.{1,8}true/);
		assert.match(look!, /failed/);
		for (const said of changed) assert.match(said, /somebody who is no owner has a role/);
	}
	assert.deepEqual(await modelOf(fix), broken);
	const [done, moved] = await ran([set({ skills: { home: false } }), put(chosen)], says());
	assert.match(done!, /now.*home.{1,8}false/);
	assert.match(moved!, /told to go on/);
});

it("tells nothing of a coordinator that somebody who reads here may not open", async () => {
	const secret = await started("Secret one");
	await w.asOwner(async (ctx) => {
		const share = withTicks(await ctx.get(Workspace, { workspace: secret }), "share")!;
		await share.setPrivate({ private: true }, ctx);
	});
	const before = await modelOf(secret);
	const [byId, byTitle] = await ran([put(await w.model([]), secret), put(undefined, "Secret one")], says());
	assert.match(byId!, /not everyone who reads here/);
	assert.match(byTitle!, /no coordinator Secret one/);
	assert.deepEqual(await modelOf(secret), before);
});

it("answers nobody but the project's own @ultimate", async () => {
	const as = (session: SessionId, wanted: JsonObject, at = session) =>
		w.server.host.root(
			async (ctx) => {
				const setup = await ctx.get(ProjectSetup, { session: at });
				const call = { conversation: ROOT_MAIN, task: 1 };
				return "branch" in wanted
					? setup.coordinator({ ...call, wanted: wanted as never }, ctx)
					: setup.configure({ ...call, wanted }, ctx);
			},
			context,
			{ principal: { kind: "worker", session } },
		);
	const other = await w.session([], await w.makeProject("Other"));
	for (const wanted of [{}, { branch: "Fix it" }] as JsonObject[]) {
		for (const session of [fix, other]) {
			await assert.rejects(as(session, wanted), /only a project's own @ultimate/);
			await assert.rejects(as(session, wanted, ultimate), /own agents only/);
		}
	}
	const [stranger] = await ran([put(undefined, other)], says());
	assert.match(stranger!, /no coordinator/);
});
