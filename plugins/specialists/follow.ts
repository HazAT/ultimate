// What landed, looked at again and again: each project's specialist files as its target branch has them. The first one gives the
// project its thing; a project without any gets nothing.
import {
	type Ctx,
	contribute,
	type FacetHost,
	idOf,
	type PiRoamPrincipal,
	reportError,
	sleep,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { makeThing, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { Ultimates } from "../agent/contract.server.ts";
import { LandedFiles, OwnCommits } from "../branches/contract.server.ts";
import { unlessEnded } from "../shared/errors.ts";
import { FILES } from "../shared/project-files.ts";
import { nearest } from "../shared/things.ts";
import { SpecialistsKind } from "./contract.ts";
import { FOLDER, specialistIn } from "./definition.ts";
import { specialistsPlugin } from "./plugin.ts";
import { ALL, SpecialistsStore } from "./store.ts";

type Root = Ctx<PiRoamPrincipal>;

/** How long after a landing what was there before still counts, in ms. */
const EVERY = 5_000;
/** How long `ultimate.branches` may take to be there: nothing here waits for one that is off. */
const READY = { readyTimeout: 2_000 };

export function serveFollowing(host: FacetHost<PiRoamPrincipal>): void {
	contribute(host, specialistsPlugin.id("follow"), (self) => {
		const { places } = self.get(Ultimates, {});
		const runtime = self.registry(ServerRuntime);
		self.onLive(async (ctx) => {
			const known = new Map<WorkspaceId, Known>();
			while (!ctx.abortSignal?.aborted) {
				for (const project of places.value)
					try {
						const now = await runtime.value.host.root(
							(root) => look(project, known.get(project) ?? NOTHING_READ, root),
							ctx,
						);
						if (now !== null) known.set(project, now);
					} catch (error) {
						if (ctx.abortSignal?.aborted) return;
						if (known.get(project)?.commit !== "")
							reportError("specialists: reading a project's files", error, ctx);
						known.set(project, NOTHING_READ);
					}
				await sleep(EVERY, ctx).catch(unlessEnded(ctx));
			}
		});
	});
}

/** The commit a project was read at last, `""`: it can't be read, and that was said; and the folder of its repository then. */
type Known = { readonly commit: string; readonly folder: string };
const NOTHING_READ: Known = { commit: "", folder: "" };

/**
 * Has the store say what landed in `project` and where it is, unless both are as `known`; how it is now. `null`: the project
 * is archived or removed, whose things are given to nobody, the server too; what was read stays until it is restored.
 */
async function look(project: WorkspaceId, known: Known, root: Root): Promise<Known | null> {
	const [line] = await (await root.get(Things, {})).archivedOf({ workspaces: [project] }, root);
	if (line?.archived !== false) return null;
	const folder = (await (await root.get(OwnCommits, { workspace: project }, READY)).folder({}, root)) ?? "";
	const files = await root.get(LandedFiles, { workspace: project }, READY);
	const isSame = known.commit !== "" && known.folder === folder;
	const landed = await files.read(
		{ folder: FOLDER, suffix: ".md", ...FILES, ...(isSame && { known: known.commit }) },
		root,
	);
	if (landed === null) return known;
	const now = { commit: landed.commit, folder };
	if (landed.files === null) return now;
	const store = await root.get(SpecialistsStore, {});
	const read = landed.files.map(specialistIn);
	const had = await store.known.all.page({}, ALL, root);
	if (read.length === 0 && !had.items.some((row) => row.project === project)) return now;
	await store.landed({ project, read }, root);
	const row = await nearest(project, SpecialistsKind.name, "here", root);
	let thing = row && idOf(SpecialistsKind, row);
	if (thing === undefined) {
		const by = { kind: "plugin", plugin: specialistsPlugin.name } as const;
		const args = { workspace: project, name: "Specialists", input: {}, by };
		thing = (await makeThing(await root.get(Things, {}), SpecialistsKind, args, root)).thing;
	}
	await store.home({ thing, project, folder }, root);
	return now;
}
