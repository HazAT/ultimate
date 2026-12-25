// What the setup may make of a Pi, and what is left of its rights: Ultimate's one session with power over this Pi, back
// from the archive, gone after an undo; and that it leaves alone what somebody made.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { inspect } from "node:util";
import {
	AllPeople,
	type Ctx,
	BACKGROUND_CONTEXT as context,
	DefaultApp,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	ShareList,
	ThingsList,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, ServerCommands, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionDefaultsKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ids,
	owner as machineOwner,
	type PagePerson,
	person,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { GlobalNow } from "../../agent/contract.server.ts";
import { GlobalKind, StandingKind } from "../../agent/contract.ts";
import { AgentStore } from "../../agent/store.ts";
import { RepositoryKind } from "../../branches/contract.ts";
import { repositoryCopy } from "../../test/repository.ts";
import { SetupNow } from "../contract.ts";
import { SetupStore } from "../store.ts";
import { checksLine } from "../told.ts";

type Root = Ctx<PiRoamPrincipal>;

let copy: Awaited<ReturnType<typeof repositoryCopy>>;
let server: TestServer;
let owner: PagePerson;
let pi: WorkspaceId;
let folder: string;

beforeEach(async () => {
	copy = await repositoryCopy({ setup: true });
	server = await testServer({ plugins: [copy.dir, TEST_MODEL_PROVIDER] }, context);
	owner = await machineOwner(server, context);
	pi = await asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));
	folder = realpathSync(mkdtempSync(join(tmpdir(), "ultimate-setup-")));
});
afterEach(async () => {
	await server?.close(context);
	await copy.remove();
	rmSync(folder, { recursive: true, force: true });
});

const asServer = <T>(fn: (ctx: Root) => Promise<T>): Promise<T> => server.host.root(fn, context);
const as = <T>(who: PagePerson, fn: (ctx: Root) => Promise<T>): Promise<T> =>
	server.host.root(fn, context, { principal: who });
const rows = async <T>(
	list: { watch(ctx: Root): Promise<{ value: { rows: readonly T[] }; stop(): unknown }> },
	ctx: Root,
) => {
	const watch = await list.watch(ctx);
	await watch.stop();
	return watch.value.rows;
};
const thingsIn = (workspace: WorkspaceId, kind: string) =>
	asServer(async (ctx) =>
		rows((await ctx.get(ThingsList, { workspace, kind: kind as never, from: "here" })).list, ctx),
	);
const global = () => asServer(async (ctx) => (await (await ctx.get(GlobalNow, {})).read({}, ctx))?.session ?? null);
/** The sessions whose agents have a role on this whole Pi. */
const powerful = () =>
	asServer(async (ctx) =>
		(await rows((await ctx.get(ShareList, { workspace: pi, thing: "" as never })).list, ctx)).flatMap(
			({ party, role }) => (party.kind === "agent" ? [`${party.session} ${role}`] : []),
		),
	);
const startApp = () => as(owner, async (ctx) => (await ctx.get(DefaultApp, {})).app.value);
const addProvider = () => testModelProvider(server, { workspace: pi, by: owner, script: ["ok"] }, context);
const command = async (undo: boolean) =>
	(await server.host.registry(ServerCommands, context)).value.get("ultimate-setup")!.run(context, { undo });
const moving = async (ctx: Root) => withTicks(await ctx.get(Workspace, { workspace: pi }), "move")!;
type Move = Awaited<ReturnType<typeof moving>>;
const move = (fn: (move: Move, ctx: Root) => Promise<unknown>) => as(owner, async (ctx) => fn(await moving(ctx), ctx));

async function eventually<T>(what: string, look: () => Promise<T | null | undefined | false>): Promise<T> {
	for (const end = Date.now() + 20_000; ; ) {
		const found = await look();
		if (found) return found;
		if (Date.now() > end)
			throw new Error(
				`timed out waiting for ${what}: ${server.errors.map((each) => ("error" in each ? inspect(each.error, { depth: 4 }) : each.kind)).join("\n")}`,
			);
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
}
/** Long enough for the setup to have done what it should not. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 1_500));

const makeProject = (
	name: string,
	by: { kind: "person"; person: string } | { kind: "agent"; session: SessionId },
	at = folder,
) =>
	asServer(async (ctx) => {
		const args = { workspace: pi, name, input: { folder: ids.folder(at) }, by: by as never };
		return (await makeWorkspace(await ctx.get(Things, {}), Project, args, ctx)).workspace;
	});
const mine = () => ({ kind: "person", person: owner.person }) as const;
/** As `who`'s page says once they made it. */
const ask = (project: WorkspaceId, who: PagePerson = owner) =>
	as(who, async (ctx) => (await ctx.get(SetupNow, {})).setUpProject({ project }, ctx));
const git = (at: string, ...args: string[]) =>
	execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.test", ...args], { cwd: at, stdio: "ignore" });
const makeRepository = (at: string, branch: string) => {
	git(at, "init", "-b", branch);
	git(at, "commit", "--allow-empty", "-m", "First");
};

it("makes one Ultimate with power over this Pi once there is a model, which nobody can take away", async () => {
	await eventually("the Home", async () => (await startApp()) === "ultimate.setup.home");
	await settled();
	// A backup can still be restored: Pi Roam does that only while there is no session.
	assert.equal(
		await asServer(async (ctx) =>
			(await ctx.get(Things, {})).hasWorkspaceOfKind({ kind: SessionWorkspace.name }, ctx),
		),
		false,
	);
	const provider = await addProvider();
	const first = await eventually("Ultimate", global);
	assert.deepEqual(await powerful(), [`${first} admin`]);
	const [defaults] = await thingsIn(pi, SessionDefaultsKind.name);
	const { model } = await asServer(async (ctx) => {
		const thing = idOf(SessionDefaultsKind, defaults!)!;
		return withTicks(await ctx.get(SessionDefaultsKind.contract, { workspace: pi, thing }), "read")!.defaults.value;
	});
	assert.equal(model?.provider, provider);
	const [thing] = await thingsIn(pi, GlobalKind.name);
	assert.equal(thing?.fixed, true);
	await assert.rejects(move((may, ctx) => may.removeThing({ thing: thing!.thing }, ctx)));
	// Archived, it comes back as it was; deleted, there is a new one.
	await move((may, ctx) => may.archiveWorkspace({ workspace: first, archived: true }, ctx));
	await eventually("it to be back", async () => (await powerful()).length === 1);
	assert.equal(await global(), first);
	await move((may, ctx) => may.removeWorkspace({ workspace: first }, ctx));
	const second = await eventually("a new one", async () => {
		const now = await global();
		return now !== first && now;
	});
	await eventually("its power", async () => (await powerful()).join() === `${second} admin`);
	assert.deepEqual(server.errors, []);
});

it("leaves nobody with power over this Pi after an undo, until it is set up again", async () => {
	await addProvider();
	const session = await eventually("Ultimate", global);
	await command(true);
	assert.deepEqual(await powerful(), []);
	assert.equal(await startApp(), "pi.home.app");
	// Nor by its own page, which offers an owner to start one where there is none.
	const [thing] = await thingsIn(pi, GlobalKind.name);
	await assert.rejects(
		as(owner, async (ctx) =>
			withTicks(
				await ctx.get(GlobalKind.contract, { workspace: pi, thing: idOf(GlobalKind, thing!)! }),
				"use",
			)!.open({}, ctx),
		),
	);
	// Something that would have the setup run, and the session restored by hand: it has no more than any other.
	const project = await makeProject("Later", mine());
	await move((may, ctx) => may.archiveWorkspace({ workspace: session, archived: false }, ctx));
	await settled();
	assert.deepEqual(await powerful(), []);
	assert.equal(await global(), null);
	await command(false);
	const next = await eventually("Ultimate again", global);
	assert.notEqual(next, session);
	assert.deepEqual(await powerful(), [`${next} admin`]);
	await eventually("the Home again", async () => (await startApp()) === "ultimate.setup.home");
	await settled();
	assert.deepEqual(await thingsIn(project, StandingKind.name), []);
});

it("gives a session its power again where an undo was cut off after taking it", async () => {
	await addProvider();
	const session = await eventually("Ultimate", global);
	await asServer(async (ctx) => {
		await (await ctx.get(SetupStore, {})).mark({ steps: ["undone"] }, ctx);
		const [thing] = await rows(
			(await ctx.get(ThingsList, { workspace: pi, kind: GlobalKind.name, from: "here" })).list,
			ctx,
		);
		await (await ctx.get(AgentStore, {})).retire({ standing: thing!.thing as never, retired: true }, ctx);
	});
	await as(owner, async (ctx) =>
		withTicks(await ctx.get(Workspace, { workspace: pi }), "share")!.unsetRole(
			{ party: { kind: "agent", session } },
			ctx,
		),
	);
	await command(false);
	assert.deepEqual(await powerful(), [`${await global()} admin`]);
});

it("goes by the owner who asked and the folder it was made in, whatever somebody changes before there is a model", async () => {
	await eventually("the Home", async () => (await startApp()) === "ultimate.setup.home");
	const other = join(folder, "other");
	const asked = join(folder, "asked");
	for (const at of [other, asked]) {
		mkdirSync(at);
		makeRepository(at, "main");
	}
	const made = await makeProject("Asked", mine(), asked);
	await ask(made);
	await settled();
	const eve = await person(server, { name: "Eve", in: [pi], role: "admin" }, context);
	const hers = await makeProject("Hers", { kind: "person", person: eve.person }, other);
	await assert.rejects(ask(hers, eve));
	await as(eve, async (ctx) => {
		const share = withTicks(await ctx.get(Workspace, { workspace: hers }), "share")!;
		await share.setRole({ party: mine(), role: "admin" }, ctx);
		await share.unsetRole({ party: { kind: "person", person: eve.person } }, ctx);
		const [row] = await rows(
			(await ctx.get(ThingsList, { workspace: made, kind: SessionDefaultsKind.name, from: "here" })).list,
			ctx,
		);
		const defaults = await ctx.get(SessionDefaultsKind.contract, {
			workspace: made,
			thing: idOf(SessionDefaultsKind, row!)!,
		});
		const edit = withTicks(defaults, "edit")!;
		const { location } = withTicks(defaults, "read")!.defaults.value;
		assert.ok(location?.kind === "folder");
		const { machine } = location.location;
		await edit.setFields({ location: { kind: "folder", location: { machine, folder: ids.folder(other) } } }, ctx);
	});
	await addProvider();
	const [repository] = await eventually("its repository", async () => {
		const found = await thingsIn(made, RepositoryKind.name);
		return found.length > 0 && found;
	});
	const at = await as(owner, async (ctx) => {
		const thing = idOf(RepositoryKind, repository!)!;
		return withTicks(await ctx.get(RepositoryKind.contract, { workspace: made, thing }), "edit")!.settings.value
			.folder;
	});
	assert.equal(at, asked);
	await settled();
	assert.deepEqual(await thingsIn(hers, StandingKind.name), []);
});

it("makes Ultimate also where a project's maker is no owner any more", async () => {
	await eventually("the Home", async () => (await startApp()) === "ultimate.setup.home");
	const bob = await person(server, { name: "Bob", in: [pi], role: "admin" }, context);
	const flag = (isOwner: boolean) =>
		as(owner, async (ctx) => (await ctx.get(AllPeople, {})).setOwner({ person: bob.person, owner: isOwner }, ctx));
	await flag(true);
	const his = await makeProject("His", { kind: "person", person: bob.person });
	await ask(his, bob);
	await settled();
	await flag(false);
	await as(owner, async (ctx) =>
		withTicks(await ctx.get(Workspace, { workspace: his }), "share")!.unsetRole(
			{ party: { kind: "person", person: bob.person } },
			ctx,
		),
	);
	await addProvider();
	await eventually("Ultimate", global);
	assert.deepEqual(await thingsIn(his, StandingKind.name), []);
});

it("sets up a new project of an owner's, as a repository only where its folder is the top of one", async () => {
	await addProvider();
	const above = await eventually("Ultimate", global);
	makeRepository(folder, "trunk");
	const made = await makeProject("Shop", mine());
	await ask(made);
	const [repository] = await eventually("its repository", async () => {
		const found = await thingsIn(made, RepositoryKind.name);
		return found.length > 0 && found;
	});
	const settings = await as(owner, async (ctx) => {
		const thing = idOf(RepositoryKind, repository!)!;
		return withTicks(await ctx.get(RepositoryKind.contract, { workspace: made, thing }), "edit")!.settings.value;
	});
	assert.deepEqual([settings.folder, settings.target, settings.checks, settings.push], [folder, "trunk", [], ""]);
	const ultimate = await eventually("its @ultimate", async () => (await thingsIn(made, StandingKind.name))[0]);
	const session = await eventually("its session", () =>
		asServer(async (ctx) => {
			const thing = idOf(StandingKind, ultimate)!;
			return withTicks(await ctx.get(StandingKind.contract, { workspace: made, thing }), "read")!.session.value;
		}),
	);
	const [line] = await asServer((ctx) => checksLine(session, ctx));
	assert.match(line!, /land on trunk untested, and are never pushed/);
	execFileSync("mkdir", ["-p", join(folder, "inside")]);
	const inside = await makeProject("Inside", mine(), join(folder, "inside"));
	await ask(inside);
	await eventually("@ultimate inside", async () => (await thingsIn(inside, StandingKind.name))[0]);
	assert.deepEqual(await thingsIn(inside, RepositoryKind.name), []);
	// Nobody else's word counts, and no role an agent gives: its own project, shared with the owner, stays as it is.
	const eve = await person(server, { name: "Eve", in: [pi], role: "admin" }, context);
	const agent = { kind: "worker", session: above } as const;
	const agents = await server.host.root(
		async (ctx) => {
			const place = withTicks(await ctx.get(Workspace, { workspace: pi }), "make")!;
			const input = { folder: ids.folder(folder) };
			const { workspace } = await place.makeWorkspace({ kind: Project.name, name: "Shared", input }, ctx);
			const share = withTicks(await ctx.get(Workspace, { workspace }), "share")!;
			await share.setRole({ party: mine(), role: "admin" }, ctx);
			return workspace;
		},
		context,
		{ principal: agent },
	);
	await assert.rejects(ask(agents, eve));
	await assert.rejects(
		server.host.root(async (ctx) => (await ctx.get(SetupNow, {})).setUpProject({ project: agents }, ctx), context, {
			principal: agent,
		}),
	);
	await settled();
	assert.deepEqual(await thingsIn(agents, StandingKind.name), []);
	assert.deepEqual(await thingsIn(agents, RepositoryKind.name), []);
	assert.deepEqual(server.errors, []);
});
