// The projects of this Pi and which session is whose @ultimate, asked on the server.
import {
	type Ctx,
	idOf,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type SessionId,
	switchedOff,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { nearest, thingIn } from "../shared/things.ts";
import { StandingKind } from "./contract.ts";
import { agentPlugin } from "./plugin.ts";

type Root = Ctx<PiRoamPrincipal>;

/** The session of `project`'s @ultimate; `null`: there is none. */
export async function ultimateIn(project: WorkspaceId, root: Root): Promise<SessionId | null> {
	const row = await thingIn(project, StandingKind.name, root);
	const thing = row === undefined ? undefined : idOf(StandingKind, row);
	if (thing === undefined) return null;
	const held = await root.get(StandingKind.contract, { workspace: project, thing });
	return withTicks(held, "read")!.session.value;
}

export type ProjectHere = {
	readonly project: WorkspaceId;
	readonly name: string;
	readonly ultimate: SessionId | null;
};

/** The projects right below Pi, each with its @ultimate's session. */
export async function projectsHere(root: Root): Promise<ProjectHere[]> {
	const children = await (await root.get(Workspace, { workspace: PI_WORKSPACE })).children.watch(root);
	await children.stop();
	const projects = children.value.rows.filter(({ kind }) => kind === Project.name);
	return Promise.all(
		projects.map(async ({ workspace, name }) => ({
			project: workspace,
			name,
			ultimate: await ultimateIn(workspace, root),
		})),
	);
}

/**
 * Whether this plugin is on. Pi Roam's list of plugins says that, not a short wait: a plugin that only takes long to
 * reload has its @ultimate still.
 */
export function isOn({ plugins }: ServerRuntime): boolean {
	const own = plugins.rows().byName(agentPlugin.name);
	return own !== undefined && !switchedOff(own.switch);
}

/** The session of the @ultimate in effect at `session`; there is none while this plugin is off or gone. */
export async function ultimateAt(
	session: SessionId,
	runtime: ServerRuntime,
	root: Root,
): Promise<SessionId | undefined> {
	if (!isOn(runtime)) return undefined;
	const row = await nearest(session, StandingKind.name, "", root);
	const thing = row && idOf(StandingKind, row);
	if (row === undefined || thing === undefined) return undefined;
	const standing = await root.get(StandingKind.contract, { workspace: row.from ?? session, thing });
	return withTicks(standing, "read")?.session.value ?? undefined;
}

/** Whether `session` is a project's @ultimate. */
export const isStanding = async (session: SessionId, runtime: ServerRuntime, root: Root): Promise<boolean> =>
	(await ultimateAt(session, runtime, root)) === session;
