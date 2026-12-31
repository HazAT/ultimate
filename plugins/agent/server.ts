// @ultimate on the server: who may make one, what it is for a caller, its session made once it exists.

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
	type Ctx,
	callerKeyOf,
	constant,
	defineFacet,
	type FacetHost,
	forbidden,
	idOf,
	invalid,
	PI_WORKSPACE,
	Pi,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	until,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import {
	OwnerAccess,
	PI_ROAM_CODE,
	ServerRuntime,
	Things,
	thingServer,
	WorkspaceKindOf,
} from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { ownWorker, peopleWith } from "../shared/admit.ts";
import { ignoring, isMissing } from "../shared/errors.ts";
import { thingIn } from "../shared/things.ts";
import { GlobalNow, GlobalSession, type Held, MainModels, MemoryMove, Ultimates } from "./contract.server.ts";
import { AboveAll, GlobalKind, StandingKind } from "./contract.ts";
import { MEMORY_LIMIT } from "./memory.ts";
import { messages } from "./messages.ts";
import { serveNow } from "./now.ts";
import { DRAFT, FeedbackKind, Running } from "./own.ts";
import { agentPlugin } from "./plugin.ts";
import {
	FORMER_GLOBAL_NAME,
	isAdmin,
	keptSession,
	notOwner,
	ownerOnly,
	SESSION_NAME,
	StandingSession,
	serveSession,
} from "./session.ts";
import { AgentStore, type StandingRow, serveStore } from "./store.ts";

/** The most @ultimates kept in view. */
const MANY = 1_000;

type Kind = typeof StandingKind | typeof GlobalKind;

export default defineFacet((host) => {
	serveStore(host);
	serveSession(host);
	serveNow(host);
	host.serve(MainModels, { compose: (table) => [...table][0]?.value ?? (async () => null) });
	host.serve(GlobalNow, (_params, self) => {
		const store = self.get(AgentStore, {});
		return { read: (_args, ctx) => store.global({}, ctx) };
	});
	host.serve(Ultimates, (_params, self) => {
		const all = self.liveQuery(self.get(AgentStore, {}).standings.all, {}, { first: MANY });
		return {
			places: self.derive([all], ([{ rows }]) =>
				rows.flatMap(({ session, project }) => (session === "" ? [] : [project])),
			),
		};
	});
	host.serve(
		AboveAll,
		({ session }, _principal, _admitted, self) => {
			const all = self.liveQuery(self.get(AgentStore, {}).standings.all, {}, { first: MANY });
			// The global one's @ultimate lives right at Pi, as no project's does.
			const pi = self.get(Workspace, { workspace: PI_WORKSPACE }).info;
			return {
				above: self.derive([all, pi], ([{ rows }, info]) =>
					rows.some((row) => row.session === session && row.project === info?.workspace),
				),
			};
		},
		{
			admit: peopleWith("read", "agent: only people who may read this chat are told whose it is"),
		},
	);
	host.serve(GlobalSession, () => ({
		keep: async ({ standing, person }, ctx) => (await ctx.get(StandingSession, { standing })).keep({ person }, ctx),
		retire: async (_args, ctx) => {
			for (const standing of await (await ctx.get(AgentStore, {})).globals({}, ctx))
				await (await ctx.get(StandingSession, { standing })).retire({}, ctx);
			return null;
		},
		admin: async ({ person }, ctx) => {
			const held: Held[] = [];
			for (const standing of await (await ctx.get(AgentStore, {})).globals({}, ctx)) {
				const one = await (await ctx.get(StandingSession, { standing })).admin({ person }, ctx);
				if (one !== null) held.push(one);
			}
			return held;
		},
		lost: async (_args, ctx) => {
			const lost: SessionId[] = [];
			for (const standing of await (await ctx.get(AgentStore, {})).globals({}, ctx)) {
				const session = await keptSession(standing, ctx);
				if (session !== null && !(await isAdmin(session, ctx))) lost.push(session);
			}
			return lost;
		},
	}));
	host.serve(MemoryMove, (_params, self) => {
		const store = self.get(AgentStore, {});
		const standingOf = async (project: WorkspaceId, ctx: Ctx<PiRoamPrincipal>) => {
			const row = await thingIn(project, StandingKind.name, ctx);
			const standing = row && idOf(StandingKind, row);
			if (standing === undefined) throw invalid("args", `agent: project ${project} has no @ultimate`);
			return standing;
		};
		return {
			export: async ({ project }, ctx) => {
				const standing = await standingOf(project, ctx);
				const lines = (await store.index.of.page({ standing }, MEMORY_LIMIT, ctx)).items;
				const all = await store.read({ standing, slugs: lines.map(({ slug }) => slug) }, ctx);
				return all.map(({ slug, kind, line, body }) => ({ slug, kind, line, body }));
			},
			import: async ({ project, memories }, ctx) => {
				const standing = await standingOf(project, ctx);
				const here = new Set(
					(await store.index.of.page({ standing }, MEMORY_LIMIT, ctx)).items.map(({ slug }) => slug),
				);
				const added = memories.filter(({ slug }) => !here.has(slug));
				if (added.length > 0)
					await store.remember({ standing, ops: added.map((memory) => ({ op: "add", ...memory })) }, ctx);
				return {
					added: added.map(({ slug }) => slug),
					kept: memories.filter(({ slug }) => here.has(slug)).map(({ slug }) => slug),
				};
			},
		};
	});
	serveUltimate(host, StandingKind);
	serveUltimate(host, GlobalKind);
	serveToolSwitches(host, FeedbackKind, [DRAFT], FeedbackSwitches);
	host.serve(
		Running,
		(_params, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			return {
				versions: async () => {
					// A release has its number in `release.json` beside `plugins/`; a checkout has none.
					const ours = runtime.value.plugins
						.rows()
						.all.find(({ manifest }) => manifest?.name === agentPlugin.name)?.dir;
					const release = ours === undefined ? undefined : await textOf(join(ours, "../../release.json"));
					const roam = await textOf(join(PI_ROAM_CODE.root, "package.json"));
					return {
						ultimate: release === undefined ? "" : String(JSON.parse(release).version ?? ""),
						roam: roam === undefined ? "" : String(JSON.parse(roam).version ?? ""),
					};
				},
			};
		},
		{ admit: ownWorker },
	);
});

const FeedbackSwitches = agentPlugin.thingValue(FeedbackKind, "switches", switchesValue([DRAFT]));

/** A file's text; `undefined`: there is none. */
function textOf(file: string): Promise<string | undefined> {
	return readFile(file, "utf8").catch(ignoring(isMissing));
}

const same = <T>(value: T) => value;
/** The global memory as version 1 of its kind has it: without `taste`. */
const v1 = <T extends { readonly kind: string }>(memories: readonly T[] | null) =>
	memories === null ? null : memories.map((each) => (each.kind === "taste" ? { ...each, kind: "decision" } : each));

/** Serves @ultimate as a project has it, or the global one: the same thing at another place, for others. */
function serveUltimate(host: FacetHost<PiRoamPrincipal>, Kind: Kind): void {
	const isGlobal = Kind === GlobalKind;
	const thingName = isGlobal ? "Ultimate's memory" : "Project memory";
	thingServer(host, Kind as typeof StandingKind, {
		// A page from before the global memory had `taste` reads it as a decision.
		...(isGlobal && {
			accepts: { 1: { state: { index: v1 }, methods: { readMemories: { args: same, result: v1 } } } },
		}),
		implement: ({ thing: standing, workspace, caller, self }) => {
			const store = self.get(AgentStore, {});
			const made = self.get(StandingSession, { standing });
			const owner =
				isGlobal && caller.kind === "person"
					? self.get(OwnerAccess, { callerKey: callerKeyOf(caller) }).owner
					: constant(true);
			/**
			 * Whether the caller gets anything of `row`. The global one is its own session's and the owners', whatever role
			 * somebody has. Of a project's, a person reads the memory at the project: through a session below, a guest of
			 * that session alone would be let in.
			 */
			const mayRead = (row: StandingRow | undefined, isOwner: boolean) =>
				caller.kind === "person"
					? isOwner && row?.project === workspace
					: !isGlobal || caller.kind === "server" || caller.session === row?.session;
			const ownRow = async (ctx: Ctx<PiRoamPrincipal>) =>
				(await store.standings.one.page({ standing }, 1, ctx)).items[0];
			const checkMayRead = async (ctx: Ctx<PiRoamPrincipal>) => {
				if (!mayRead(await ownRow(ctx), await until(owner, () => true, ctx)))
					throw forbidden("agent: this memory is not for this caller, or not here", {
						message: messages.message(isGlobal ? "globalRole" : "memoryRole"),
					});
			};
			return {
				session: () =>
					self.derive(
						[self.liveQuery(store.standings.one, { standing }, { first: 1 }), owner],
						([{ rows }, isOwner]) => (isGlobal && !mayRead(rows[0], isOwner) ? null : rows[0]?.session || null),
					),
				index: () =>
					self.derive(
						[
							self.liveQuery(store.standings.one, { standing }, { first: 1 }),
							self.liveQuery(store.index.of, { standing }, { first: MEMORY_LIMIT }),
							owner,
						],
						([own, { rows }, isOwner]) =>
							mayRead(own.rows[0], isOwner) ? (rows as (typeof rows)[number][]) : null,
					),
				open: async (_args, ctx) => {
					if (caller.kind !== "person") throw forbidden("agent: a person opens @ultimate");
					if (isGlobal) await ownerOnly(caller.person, ctx);
					return made.ensure({ person: caller.person }, ctx);
				},
				readMemories: async ({ slugs }, ctx) => {
					await checkMayRead(ctx);
					return store.read({ standing, slugs }, ctx);
				},
				remember: async ({ ops }, ctx) => {
					// `caller` is the link's own principal, never an argument.
					if (caller.kind !== "agent" || caller.session !== (await ownRow(ctx))?.session)
						throw forbidden("agent: only @ultimate, the standing session, writes its memory");
					return store.remember({ standing, ops }, ctx);
				},
				forget: async ({ slug }, ctx) => {
					await checkMayRead(ctx);
					await store.remember({ standing, ops: [{ op: "delete", slug }] }, ctx);
					return null;
				},
			};
		},
		making: async ({ thing: standing, workspace: project, by }, ctx) => {
			if (by.kind !== "person") throw notOwner();
			await ownerOnly(by.person, ctx);
			const { kind } = await ctx.get(WorkspaceKindOf, { workspace: project });
			if ((await until(kind, () => true, ctx)) !== (isGlobal ? Pi : Project).name)
				throw invalid("args", `agent: ${project} is not where this @ultimate lives`, {
					message: messages.message(isGlobal ? "globalOnly" : "projectOnly"),
				});
			const maker = isGlobal ? { maker: by.person } : {};
			await (await ctx.get(AgentStore, {})).start({ standing, project, ...maker }, ctx);
		},
		// Retried until it succeeds, after a crash too. The thing opens the memory: under its own name it stood in the
		// sidebar as a second "@ultimate" beside the session. A name someone chose stays.
		made: async ({ thing: standing, by }, ctx) => {
			const things = await ctx.get(Things, {});
			if ([SESSION_NAME, FORMER_GLOBAL_NAME].includes((await things.nameOf({ thing: standing }, ctx)) ?? ""))
				await things.rename({ thing: standing, name: thingName }, ctx);
			// `making` let only a person through.
			if (by.kind !== "person") return;
			await (await ctx.get(StandingSession, { standing })).ensure({ person: by.person }, ctx);
		},
		// Retried until it succeeds.
		deleted: async (standing, ctx) => {
			if (isGlobal) await (await ctx.get(StandingSession, { standing })).end({}, ctx);
			else await (await ctx.get(AgentStore, {})).clear({ standing }, ctx);
		},
		workspaceGone: async (workspace, ctx) => {
			await (await ctx.get(AgentStore, {})).gone({ session: sessionOf(workspace) }, ctx);
		},
	});
}
