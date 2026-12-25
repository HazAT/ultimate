// A project's agents on the server: the family with what each is told, from the same constants the agents get, and the
// thing that puts them in the sidebar.
import {
	allow,
	type Ctx,
	constant,
	deny,
	type FacetHost,
	idOf,
	type PiRoamPrincipal,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { makeThing, ServerRuntime, Things, thingServer } from "@earendil-works/pi-roam/v1/server";
import { ULTIMATE, ULTIMATE_PURPOSE } from "../agent/contract.server.ts";
import { StandingKind } from "../agent/contract.ts";
import { COORDINATOR, COORDINATOR_PURPOSE } from "../branches/contract.server.ts";
import { nearest } from "../shared/things.ts";
import { type Agent, AgentsKind } from "./agents.ts";
import { AgentsOf } from "./own.ts";
import { helperAt, OwnAgentsAt, ownAt, serveOwnAgents } from "./own-agents.ts";
import { crewPlugin } from "./plugin.ts";
import { EDITING_PRINCIPLES, PRINCIPLES, REFUSED } from "./prompt.ts";
import { ROLES, type RoleName } from "./roles.ts";

type Root = Ctx<PiRoamPrincipal>;

const helper = (name: RoleName): Agent => {
	const { purpose, tools } = ROLES[name];
	return { name, purpose, tools: [...tools], refused: [] };
};
const FAMILY: Agent[] = [
	{ name: "ultimate", purpose: ULTIMATE_PURPOSE, tools: null, refused: [...REFUSED] },
	{ name: "coordinator", purpose: COORDINATOR_PURPOSE, tools: null, refused: [] },
	...(["reviewer", "tester", "scout", "worker", "designer"] as const).map(helper),
];

/** What `name` is told at `workspace`, without what differs from one session or task to the next. */
async function toldTo(name: string, workspace: WorkspaceId, root: Root): Promise<string> {
	if (name === "ultimate") return `${ULTIMATE}\n\n${PRINCIPLES}`;
	if (name === "coordinator") return `${COORDINATOR}\n\n${EDITING_PRINCIPLES}`;
	return (await helperAt(name, workspace, root)).text;
}

export function serveAgents(host: FacetHost<PiRoamPrincipal>): void {
	serveOwnAgents(host);
	thingServer(host, AgentsKind, {
		implement: ({ workspace, self }) => {
			const runtime = self.registry(ServerRuntime);
			return {
				family: () => constant(FAMILY),
				own: () => self.get(OwnAgentsAt, { workspace }).own,
				instructions: ({ name }, ctx) => runtime.value.host.root((root) => toldTo(name, workspace, root), ctx),
			};
		},
	});
	host.serve(
		AgentsOf,
		({ session }, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			return {
				open: (_args, ctx) =>
					runtime.value.host.root(async (root) => {
						const row = await nearest(session, StandingKind.name, "", root);
						const thing = row && idOf(StandingKind, row);
						if (row === undefined || thing === undefined) return null;
						const workspace = row.from ?? session;
						const ultimate = withTicks(await root.get(StandingKind.contract, { workspace, thing }), "read")!;
						if (ultimate.session.value !== session) return null;
						if ((await nearest(workspace, AgentsKind.name, "here", root)) !== undefined) return null;
						const by = { kind: "plugin", plugin: crewPlugin.name } as const;
						const args = { workspace, name: "Agents", input: {}, by };
						await makeThing(await root.get(Things, {}), AgentsKind, args, root);
						return null;
					}, ctx),
				own: (_args, ctx) =>
					runtime.value.host.root(async (root) => {
						const files = (await ownAt(session, root)) ?? [];
						return files
							.filter(({ adds, fault }) => !adds && fault === null)
							.map(({ name, description }) => ({ name, description }));
					}, ctx),
				role: ({ role }, ctx) =>
					runtime.value.host.root(async (root) => {
						const { text, tools } = await helperAt(role, session, root);
						return { text, tools };
					}, ctx),
			};
		},
		{
			admit: ({ session }, principal) =>
				constant(
					principal.kind === "worker" && principal.session === session
						? allow({})
						: deny("crew: only a session's own worker asks for its project's agents"),
				),
		},
	);
}
