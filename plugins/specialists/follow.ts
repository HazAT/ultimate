// What landed, looked at again and again: each project's specialist files as its target branch has them, and those plugins
// supply for it, where no file has the same name. The first one gives the project its thing; a project without any gets nothing.
import {
	type Ctx,
	contribute,
	type FacetHost,
	idOf,
	type PiRoamPrincipal,
	reportError,
	sleep,
	type TableItem,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { makeThing, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { Ultimates } from "../agent/contract.server.ts";
import { type LandedFile, LandedFiles, OwnCommits } from "../branches/contract.server.ts";
import { unlessEnded } from "../shared/errors.ts";
import { FILES } from "../shared/project-files.ts";
import { nearest } from "../shared/things.ts";
import { type SuppliedSpecialist, SuppliedSpecialists } from "./contract.supply.ts";
import { SpecialistsKind } from "./contract.ts";
import { FOLDER, type Said, specialistIn } from "./definition.ts";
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
		const supplied = self.registry(SuppliedSpecialists);
		self.onLive(async (ctx) => {
			const known = new Map<WorkspaceId, Known>();
			while (!ctx.abortSignal?.aborted) {
				for (const project of places.value)
					try {
						// By the plugin's title, as its row on the Plugins page reads.
						const { all } = runtime.value.plugins.rows();
						const titleOf = (plugin: string) =>
							all.find((row) => row.plugin === plugin)?.manifest?.title ?? plugin;
						const theirs = supplied.value.flatMap((item) =>
							item.value.project === project ? [{ ...item, plugin: titleOf(item.plugin) }] : [],
						);
						const now = await runtime.value.host.root(
							(root) => look(project, known.get(project) ?? NOTHING_READ, theirs, root),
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

/**
 * The commit a project was read at last, `""`: it can't be read, and that was said; the folder of its repository then; and
 * what plugins supplied for it then.
 */
type Known = { readonly commit: string; readonly folder: string; readonly supplied: readonly Supplied[] };
type Supplied = TableItem<SuppliedSpecialist>;
const NOTHING_READ: Known = { commit: "", folder: "", supplied: [] };

/**
 * Has the store say what landed in `project`, what `supplied` says for it, and where it is, unless all is as `known`; how it
 * is now. `null`: the project is archived or removed, whose things are given to nobody, the server too; what was read stays
 * until it is restored.
 */
async function look(
	project: WorkspaceId,
	known: Known,
	supplied: readonly Supplied[],
	root: Root,
): Promise<Known | null> {
	const [line] = await (await root.get(Things, {})).archivedOf({ workspaces: [project] }, root);
	if (line?.archived !== false) return null;
	const folder = (await (await root.get(OwnCommits, { workspace: project }, READY)).folder({}, root)) ?? "";
	const files = await root.get(LandedFiles, { workspace: project }, READY);
	const isSame = known.commit !== "" && known.folder === folder && isSameSupply(known.supplied, supplied);
	const landed = await files.read(
		{ folder: FOLDER, suffix: ".md", ...FILES, ...(isSame && { known: known.commit }) },
		root,
	);
	// Only where the files can be read, as a file's: without a Repository, or while git fails, all stays as it was.
	if (landed === null) return known;
	const now = { commit: landed.commit, folder, supplied };
	if (landed.files === null) return now;
	const store = await root.get(SpecialistsStore, {});
	const had = (await store.known.all.page({}, ALL, root)).items.filter((row) => row.project === project);
	const fromFiles = landed.files.map((file): Said => ({ ...specialistIn(file), by: "" }));
	const fromPlugins = supplied
		.map(({ value, plugin }): Said => ({ ...specialistIn(fileOf(value)), by: plugin }))
		.filter(({ id }) => !fromFiles.some((file) => file.id === id))
		.slice(0, FILES.max);
	const read = [...fromFiles, ...fromPlugins];
	if (read.length === 0 && had.length === 0) return now;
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

/** Whether both say the same: a plugin's list is kept while it doesn't change, so mostly its very entries. */
const isSameSupply = (a: readonly Supplied[], b: readonly Supplied[]) =>
	a.length === b.length &&
	a.every(
		(each, at) =>
			each.plugin === b[at]!.plugin &&
			each.value.name === b[at]!.value.name &&
			each.value.text === b[at]!.value.text,
	);

/** What `supplied` says, as a landed file would say it. */
const fileOf = ({ name, text }: SuppliedSpecialist): LandedFile => ({
	name: `${name}.md`,
	text,
	// As `ultimate.branches` reads a landed file.
	why: new TextEncoder().encode(text).length > FILES.bytes ? "size" : /[\0\ufffd]/.test(text) ? "text" : "",
});
