// A landing in full, for whoever opens it: what was logged of it, what its commands printed, and what git says it brought.
import { type Caller, type Ctx, type PiRoamPrincipal, reportError } from "@earendil-works/pi-roam/v1";
import { seenBranch } from "./branches.ts";
import type { LandingRecord, RepositoryId, SubmissionId } from "./contract.ts";
import { broughtBy } from "./git.ts";
import { refused } from "./own.ts";
import { plainLogged } from "./plain.ts";
import { BranchesStore } from "./stored.ts";

/** The most commits told by name. */
const COMMITS = 20;
const NOTHING = { commits: [], count: 0, files: 0, added: 0, removed: 0 };

/** Submission `submission` as `caller` gets it, in the server's `ctx`; what a command printed only with `edit`. */
export async function recordOf(
	repository: RepositoryId,
	caller: Caller,
	submission: SubmissionId,
	edit: boolean,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<LandingRecord> {
	const store = await ctx.get(BranchesStore, {});
	const found = await store.record({ repository, submission }, ctx);
	const settings = await store.repository({ repository }, ctx);
	if (found === null || settings === null || !(await seenBranch(repository, caller, found.branch, edit, ctx)))
		throw refused("there is no such landing");
	const { logged, divergence, landed, outputs } = found;
	const whole = edit || caller.kind === "server";
	return {
		logged: logged && !whole ? plainLogged(logged) : logged,
		divergence,
		outputs: whole ? outputs : [],
		...(landed === "" ? NOTHING : await brought(settings.folder, landed, ctx)),
	};
}

async function brought(folder: string, landed: string, ctx: Ctx<PiRoamPrincipal>) {
	try {
		return await broughtBy(folder, landed, COMMITS);
	} catch (error) {
		// The commit may be gone, or the repository moved: the rest still stands.
		reportError(`branches: what ${landed} brought`, error, ctx);
		return NOTHING;
	}
}
