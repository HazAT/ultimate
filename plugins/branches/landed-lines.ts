// The lines each landing brought, for the lander's page. Read from git, never beside a landing: what a commit changed
// never changes, so each is read once while the server runs, and those from before the log count too.
import {
	allow,
	type Ctx,
	constant,
	deny,
	type FacetHost,
	type PiRoamPrincipal,
	reportError,
	type Watchable,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { type RepositoryId, RepositoryKind } from "./contract.ts";
import { type Changed, changedBy } from "./git.ts";
import { LandedLines } from "./lines.ts";
import { BranchesStore } from "./stored.ts";

export function serveLines(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		LandedLines,
		(_params, principal, _admitted, self) => {
			const store = self.get(BranchesStore, {});
			const runtime = self.registry(ServerRuntime);
			return {
				of: async ({ workspace, repository }, ctx) => {
					// As the caller, so that nobody hears of a landing they don't see.
					const landed = await runtime.value.host.root((root) => landedIn(workspace, repository, root), ctx, {
						principal,
					});
					const settings = await store.repository({ repository }, ctx);
					if (settings === null) return [];
					const unread = landed.filter((commit) => !known.has(commit));
					try {
						for (const [commit, changed] of await changedBy(settings.folder, unread, ctx.abortSignal))
							known.set(commit, changed);
					} catch (error) {
						// What git says may name the folder. The log stands without these lines.
						if (ctx.abortSignal?.aborted) throw error;
						reportError("branches: the lines landings brought", error, ctx);
					}
					return landed.flatMap((commit) => {
						const changed = known.get(commit);
						return changed === undefined
							? []
							: [{ landed: commit, added: changed.added, removed: changed.removed }];
					});
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "person" ? allow({}) : deny("branches: only a person has the lander's page")),
		},
	);
}

const known = new Map<string, Changed>();

/** The commits landed in `repository`, as the caller of `ctx` sees them. */
async function landedIn(
	workspace: WorkspaceId,
	repository: RepositoryId,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<string[]> {
	const { log, branches } = await ctx.get(RepositoryKind.contract, { workspace, thing: repository });
	const [logged, last] = await Promise.all([log && rowsOf(log, ctx), branches && rowsOf(branches, ctx)]);
	// What only its branch tells of is from before the log.
	const landed = [...(logged ?? []), ...(last ?? []).map((branch) => branch.last)].map((end) => end?.landed ?? "");
	return [...new Set(landed)].filter((commit) => commit !== "");
}

/** What `list` has now. */
async function rowsOf<Row>(list: Watchable<{ rows: Row[] }>, ctx: Ctx<PiRoamPrincipal>): Promise<Row[]> {
	const watch = await list.watch(ctx);
	await watch.stop();
	return watch.value.rows;
}
