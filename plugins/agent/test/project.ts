// A real server with the plugin and a project whose sessions run on the test model provider, for the tests.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	type Reference,
	type SessionId,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ids,
	owner as machineOwner,
	type PagePerson,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { repositoryCopy } from "../../test/repository.ts";
import { type StandingId, StandingKind } from "../contract.ts";

export type TestProject = {
	/** The server; a restart's test puts the next one here. */
	server: TestServer;
	/** The plugin's folder as the server loads it. */
	readonly plugin: string;
	readonly owner: PagePerson;
	readonly project: WorkspaceId;
	close(): Promise<void>;
};

/** `serve` starts the server where a test needs more than one (a page). */
export async function testProject(
	serve: (plugins: string[]) => Promise<TestServer> = (plugins) => testServer({ plugins }, context),
): Promise<TestProject> {
	const copy = await repositoryCopy();
	const folder = await mkdtemp(join(tmpdir(), "ultimate-agent-"));
	const plugin = join(copy.dir, "agent");
	const server = await serve([copy.dir, TEST_MODEL_PROVIDER]);
	const owner = await machineOwner(server, context);
	const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	const provider = await testModelProvider(server, { workspace: pi, by: owner, script: ["ok"] }, context);
	const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
	const { workspace: project } = await server.host.root(
		async (ctx) =>
			makeWorkspace(
				await ctx.get(Things, {}),
				Project,
				{ workspace: pi, name: "Shop", input: { folder: ids.folder(folder), model }, by: person(owner) },
				ctx,
			),
		context,
	);
	const made: TestProject = {
		server,
		plugin,
		owner,
		project,
		async close() {
			await made.server.close(context);
			await copy.remove();
			await rm(folder, { recursive: true, force: true });
		},
	};
	return made;
}

export function person({ person }: PagePerson) {
	return { kind: "person", person } as const;
}

/** Runs `fn` as trusted server code. */
export function asServer<T>(p: TestProject, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return p.server.host.root(fn, context);
}

/** Runs `fn` as `who`: over a link signed in as a person, or as a session's own agents. */
export async function as<T>(
	p: TestProject,
	who: PagePerson | SessionId,
	fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
): Promise<T> {
	if (typeof who === "string") return p.server.host.root(fn, context, { principal: { kind: "worker", session: who } });
	return (await p.server.client(who, context)).root(fn, context);
}

/** Makes @ultimate in the project as `who`, from their page. */
export async function makeStanding(p: TestProject, who: PagePerson): Promise<StandingId> {
	return as(p, who, async (ctx) => {
		const make = withTicks(await ctx.get(Workspace, { workspace: p.project }), "make")!;
		const { thing } = await make.makeThing({ kind: StandingKind.name, name: "@ultimate", input: {} }, ctx);
		return thing as StandingId;
	});
}

/** @ultimate as the holder of `ctx` in `workspace` gets it. */
export function standingIn(
	workspace: WorkspaceId,
	thing: StandingId,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Reference<typeof StandingKind.contract>> {
	return ctx.get(StandingKind.contract, { workspace, thing });
}

/** The standing session, once it is made. */
export function standingSession(p: TestProject, standing: StandingId): Promise<SessionId> {
	return asServer(p, async (ctx) => {
		const ref = await standingIn(p.project, standing, ctx);
		return (await until(ref.session!, (session) => session !== null, within("the standing session", ctx)))!;
	});
}

/** The names of the sessions right in the project, by id. */
export function sessionsIn(p: TestProject): Promise<ReadonlyMap<WorkspaceId, string>> {
	return asServer(p, async (ctx) => {
		const { children } = await ctx.get(Workspace, { workspace: p.project });
		const { rows } = await until(children, () => true, ctx);
		return new Map(rows.filter(({ kind }) => kind === SessionWorkspace.name).map((row) => [row.workspace, row.name]));
	});
}

/** Another session in the project. */
export function otherSession(p: TestProject, name: string): Promise<WorkspaceId> {
	return asServer(p, async (ctx) => {
		const args = { workspace: p.project, name, input: {}, by: person(p.owner) };
		return (await makeWorkspace(await ctx.get(Things, {}), SessionWorkspace, args, ctx)).workspace;
	});
}
