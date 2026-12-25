// A project as the scripts read it: its @ultimate, its memory, its branches and its landing queue.
import { idOf, ThingsList, until, Workspace } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ourContract } from "./contracts.mjs";
import { there } from "./session.mjs";

// A checkout without one of the plugins gets a project without its thing.
export const StandingKind = (await ourContract("agent"))?.StandingKind;
export const RepositoryKind = (await ourContract("branches"))?.RepositoryKind;

/** Every project right below Pi: its id and name. */
export async function projects(ctx) {
	const { children } = await ctx.get(Workspace, { workspace: "" });
	const { rows } = await until(children, there, ctx);
	return rows.filter((row) => row.kind === Project.name);
}

/** The id of the project `name` right below Pi. */
export async function projectNamed(ctx, name) {
	const found = (await projects(ctx)).find((row) => row.name === name);
	if (found === undefined) throw new Error(`no project "${name}"`);
	return found.workspace;
}

/** The project's one thing of `Kind`, opened; none when the project has none. */
export async function thingOf(ctx, workspace, Kind) {
	if (Kind === undefined) return undefined;
	const things = await ctx.get(ThingsList, { workspace, kind: Kind.name, from: "" });
	const [row] = (await until(things.list, there, ctx)).rows;
	if (row === undefined) return undefined;
	return ctx.get(Kind.contract, { workspace, thing: idOf(Kind, row) });
}

export async function status(ctx, project) {
	const repository = await thingOf(ctx, project, RepositoryKind);
	const standing = await thingOf(ctx, project, StandingKind);
	return {
		project,
		...(standing && {
			ultimate: await until(standing.session, there, ctx),
			memory: await until(standing.index, there, ctx),
		}),
		...(repository && {
			branches: (await until(repository.branches, there, ctx)).rows,
			queue: (await until(repository.queue, there, ctx)).rows,
		}),
	};
}
