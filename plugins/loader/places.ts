// Which projects' repositories this Pi's plugins run from, and where their @ultimate is.
import {
	type Ctx,
	idOf,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type SessionId,
	ThingsList,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { StandingKind } from "../agent/contract.ts";
import { RepositoryKind } from "../branches/contract.ts";
import { wordsOf } from "./problems.ts";

type RoamCtx = Ctx<PiRoamPrincipal>;

/** How long a plugin of ours that doesn't run is waited for, in ms. */
const READY = { readyTimeout: 2_000 };

/** A project's repository. */
export type Source = {
	readonly project: WorkspaceId;
	readonly folder: string;
	readonly target: string;
	/** The session of the project's @ultimate; empty: none. */
	readonly ultimate: SessionId | "";
};

/** The repositories found, and what each plugin of ours that doesn't answer said, by its name. */
export type Sources = { readonly found: readonly Source[]; readonly silent: ReadonlyMap<string, string> };

/**
 * The repositories of the projects right below Pi, each as `known` where `ultimate.branches` or `ultimate.agent` doesn't
 * answer: broken, or refusing data that a newer version of it stored, which Pi Roam's own records don't show.
 */
export async function sourcesOf(known: readonly Source[], ctx: RoamCtx): Promise<Sources> {
	const children = await (await ctx.get(Workspace, { workspace: PI_WORKSPACE })).children.watch(ctx);
	await children.stop();
	const found: Source[] = [];
	const silent = new Map<string, string>();
	const asked = async <T>(plugin: string, ask: () => Promise<T>): Promise<T | undefined> => {
		try {
			return await ask();
		} catch (error) {
			ctx.abortSignal?.throwIfAborted();
			silent.set(plugin, wordsOf(error));
			return undefined;
		}
	};
	for (const { workspace, kind } of children.value.rows) {
		if (kind !== Project.name) continue;
		const thing = await thingIn(workspace, RepositoryKind, ctx);
		if (thing === undefined) continue;
		const before = known.find(({ project }) => project === workspace);
		const settings = await asked("ultimate.branches", async () => {
			const held = await ctx.get(RepositoryKind.contract, { workspace, thing }, READY);
			return withTicks(held, "edit")?.settings.value;
		});
		const { folder, target } = settings ?? before ?? { folder: "", target: "" };
		if (folder === "") continue;
		const ultimate = await asked("ultimate.agent", () => ultimateOf(workspace, ctx));
		found.push({ project: workspace, folder, target, ultimate: ultimate ?? before?.ultimate ?? "" });
	}
	return { found, silent };
}

/** The session of `project`'s @ultimate, if there is one. */
async function ultimateOf(project: WorkspaceId, ctx: RoamCtx): Promise<SessionId | ""> {
	const thing = await thingIn(project, StandingKind, ctx);
	if (thing === undefined) return "";
	const held = await ctx.get(StandingKind.contract, { workspace: project, thing }, READY);
	return withTicks(held, "read")?.session.value ?? "";
}

async function thingIn<K extends typeof StandingKind | typeof RepositoryKind>(
	workspace: WorkspaceId,
	Kind: K,
	ctx: RoamCtx,
) {
	const things = await ctx.get(ThingsList, { workspace, kind: Kind.name, from: "here" });
	const listed = await things.list.watch(ctx);
	await listed.stop();
	const [row] = listed.value.rows;
	return row === undefined ? undefined : idOf(Kind, row);
}
