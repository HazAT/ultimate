// Cleaning up a finished branch, as a job that runs again after a crash or a reload: its worktree and git branch
// removed. Nothing goes that isn't on the target, unless a person discarded exactly that. Its session stays readable
// for `READABLE_MS`, read only on the page, and is archived after that (`archiveLater`, in the store).
//
// The intent is stored first, with the commit the git branch is deleted at. The worktree is looked at once more right
// before the folder is moved aside in one step: a folder found aside was judged before, so a run after a crash only
// has to finish deleting it.
import {
	type Ctx,
	epochNow,
	type PiRoamPrincipal,
	reportError,
	type SessionId,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { agentsOf } from "../shared/agents.ts";
import { isClosed } from "../shared/closed.ts";
import { isLive } from "./asking.ts";
import { ArchivedNow, chatOf } from "./chats.ts";
import type { BranchId } from "./contract.ts";
import { Away, type Clone } from "./elsewhere.ts";
import { clearAside, type Holds, holdsOf, isAside, putBack, setAside } from "./holds.ts";
import { endLeftovers } from "./leftovers.ts";
import { PreviewsObject } from "./previews.ts";
import { wordsOf } from "./reports.ts";
import { BranchesStore } from "./stored.ts";

/** A finished branch, as stored. */
export type Finished = {
	readonly branch: BranchId;
	readonly folder: string;
	/** The branch it landed on, else the one landings go to now. */
	readonly target: string;
	/** The branch landings go to now. */
	readonly aim: string;
	readonly project: WorkspaceId;
	readonly session: SessionId | null;
	/** Both empty for a branch that worked in `folder` itself. */
	readonly gitBranch: string;
	readonly worktree: string;
	/** Where the worktree is a clone on another machine. */
	readonly clone?: Clone | undefined;
	/** Whether its removal was begun, and the commit its git branch goes at. */
	readonly removing: boolean;
	readonly tip: string;
	/** The work a person discarded (`Holds.work`); empty: none. */
	readonly discard: string;
};

/** The writes of a cleanup, each one commit. */
export type CleanupRows = {
	/** The branch while it is to be cleaned up; `undefined` once it isn't (submitted again, cleaned up). */
	get(ctx: Ctx<PiRoamPrincipal>): Promise<Finished | undefined>;
	/** Stores the intent. As `kept`, it changes nothing once the branch is another's to decide on (see `get`). */
	removing(tip: string, ctx: Ctx<PiRoamPrincipal>): Promise<void>;
	kept(reason: string, work: string, ctx: Ctx<PiRoamPrincipal>): Promise<void>;
	done(ctx: Ctx<PiRoamPrincipal>): Promise<void>;
	/** Its machine is out of reach: the store tries it again later, with a new run. */
	away?(ctx: Ctx<PiRoamPrincipal>): Promise<void>;
};

/** What a cleanup does outside the store. Each may run again after it was done. */
export const ACTS = { preview, idle, leftovers, archive, back, holds, aside, clear };

/** Cleans up a branch, from wherever an earlier run got to. */
export async function cleanUp(rows: CleanupRows, acts: typeof ACTS, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	for (let row = await rows.get(ctx); row !== undefined; row = await rows.get(ctx)) {
		try {
			if (!row.removing) {
				await acts.preview(row, ctx);
				await acts.idle(row, ctx);
				await acts.leftovers(row);
				// Submitted or discarded while its session worked.
				const now = await rows.get(ctx);
				if (now === undefined) return;
				const found = await acts.holds(now);
				if (stays(found, now)) return await rows.kept(found.reason, found.work, ctx);
				await rows.removing(found.tip, ctx);
				continue;
			}
			if (!(await (row.clone?.isAside() ?? isAside(row.worktree)))) {
				const found = await acts.holds(row);
				if (stays(found, row)) {
					await acts.back(row, ctx);
					return await rows.kept(found.reason, found.work, ctx);
				}
				if (found.tip !== row.tip) {
					await rows.removing(found.tip, ctx);
					continue;
				}
				await acts.aside(row);
			}
			await acts.clear(row);
			return await rows.done(ctx);
		} catch (error) {
			if (ctx.abortSignal?.aborted) throw error;
			if (error instanceof Away) return await rows.away?.(ctx);
			if (row.removing) await acts.back(row, ctx);
			return await rows.kept(`it could not be cleaned up: ${wordsOf(error)}`, "", ctx);
		}
	}
}

/** Whether `found` keeps the branch: work that isn't exactly what a person discarded. */
const stays = (found: Holds, { discard }: Finished) =>
	found.reason !== "" && (found.work === "" || found.work !== discard);

async function holds({ folder, worktree, gitBranch, target, aim, clone }: Finished): Promise<Holds> {
	if (clone !== undefined) return clone.holds({ target, aim });
	if (gitBranch === "") return { tip: "", reason: "", work: "" };
	return holdsOf(folder, { path: worktree, branch: gitBranch, target, aim });
}

async function aside({ worktree, clone }: Finished): Promise<void> {
	if (clone !== undefined) return clone.setAside();
	if (worktree !== "") await setAside(worktree);
}

async function clear({ folder, worktree, gitBranch, tip, clone }: Finished): Promise<void> {
	if (clone !== undefined) return clone.clear(tip);
	if (worktree !== "") await clearAside(folder, { path: worktree, branch: gitBranch, tip });
}

/** Ends the branch's preview: it runs from the worktree, which goes, and its link would show what didn't land. */
async function preview({ branch }: Pick<Finished, "branch">, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	await (await ctx.get(PreviewsObject, {})).close({ branch }, ctx);
}

/** Ends what the branch's session left running, whether the worktree goes or is kept. */
async function leftovers({ clone, session }: Finished): Promise<void> {
	// A clone's processes run on its machine, out of reach here.
	if (clone === undefined && session !== null) await endLeftovers(session);
}

/** Waits until nothing runs in the branch's session; one archived or deleted is idle. */
async function idle({ session }: Pick<Finished, "session">, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	while (session !== null && (await isLive(session, ctx))) {
		try {
			const agent = await agentsOf(session, ctx);
			if (agent !== undefined)
				await until(agent.conversations, ({ rows }) => rows.every(({ run }) => run.kind !== "busy"), ctx);
			return;
		} catch (error) {
			// Archived or deleted meanwhile: its agent is out of reach.
			if (ctx.abortSignal?.aborted || (await isLive(session, ctx))) throw error;
		}
	}
}

async function archive(
	{ session }: Pick<Finished, "session">,
	host: ServerRuntime["host"],
	ctx: Ctx<PiRoamPrincipal>,
): Promise<void> {
	if (session === null || !(await isLive(session, ctx))) return;
	const { parent } = (await ctx.get(Workspace, { workspace: session })).info.value;
	if (parent === null) throw new Error(`session ${session} is in no project`);
	// Nobody can read it afterwards. A chat that can't be kept holds up no archive.
	const failed = (error: unknown) => {
		if (ctx.abortSignal?.aborted) throw error;
		reportError(`branches: keeping the chat of session ${session}`, error, ctx);
		return undefined;
	};
	// Who was kept out of it nobody can ask afterwards: one closed to somebody of its project is kept as a Private one,
	// looked at again once it was read.
	const closed = () => isClosed({ session, project: parent }, host, ctx);
	const read = (await closed()) ? undefined : await chatOf(session, ctx).catch(failed);
	const chat = read !== undefined && !(await closed()) ? read : undefined;
	await setArchived(parent, session, true, ctx);
	const by = epochNow();
	if (chat === undefined) return;
	const row = await (await ctx.get(ArchivedNow, {})).find({ place: parent, session }, ctx).catch(failed);
	// Restored and archived again already: it may have become Private in between.
	if (!row || row.archivedAt > by) return;
	const store = await ctx.get(BranchesStore, {});
	await store.keepChat({ session, archivedAt: row.archivedAt, project: parent, ...chat }, ctx).catch(failed);
}

/** Brings back what this cleanup put away of a branch that is kept after all. */
async function back(row: Finished, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	const { session, project, folder, worktree, gitBranch, clone } = row;
	try {
		if (clone !== undefined) await clone.putBack();
		else if (worktree !== "") await putBack(folder, { path: worktree, branch: gitBranch });
		if (session === null) return;
		const [found] = await (await ctx.get(Things, {})).archivedOf({ workspaces: [session] }, ctx);
		if (found?.archived) await setArchived(project, session, false, ctx);
	} catch (error) {
		if (ctx.abortSignal?.aborted) throw error;
		reportError(`branches: bringing back ${session ?? worktree}`, error, ctx);
	}
}

async function setArchived(parent: WorkspaceId, session: SessionId, archived: boolean, ctx: Ctx<PiRoamPrincipal>) {
	// The server has every tick.
	const move = withTicks(await ctx.get(Workspace, { workspace: parent }), "move")!;
	await move.archiveWorkspace({ workspace: session, archived }, ctx);
}
