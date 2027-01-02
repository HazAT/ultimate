// Starting a branch, as a job that runs again after a crash or a reload. What is done already is read from the branch's
// row and from the disk, so no step is done twice.
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
	BACKGROUND_CONTEXT,
	type Ctx,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { makeWorkspace, OneThing, processLock, type ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { makeScratch } from "../shared/scratch.ts";
import { endLeftover, runCommand } from "./command.ts";
import type { BranchId } from "./contract.ts";
import { Away, type Clone, newPatience } from "./elsewhere.ts";
import { addWorktree, dropBranch, removeWorktree } from "./git.ts";
import { branchesPlugin } from "./plugin.ts";
import { deliver, wordsOf } from "./reports.ts";

/** A branch being started, as stored. */
export type Starting = {
	readonly branch: BranchId;
	readonly folder: string;
	readonly setup: readonly string[];
	/** The files its session gets in its context, which have to be there once it is set up. */
	readonly files: readonly string[];
	readonly project: WorkspaceId;
	readonly title: string;
	readonly prompt: string;
	/** All three empty for a branch that works in `folder` itself. */
	readonly gitBranch: string;
	readonly worktree: string;
	readonly base: string;
	/** The branch it is to land on. */
	readonly target: string;
	/** Where its worktree is a clone on another machine, and that machine. */
	readonly clone: Clone | undefined;
	readonly machine: string;
	readonly model: ModelChoice | null;
	/** Its worktree is there and set up. */
	readonly prepared: boolean;
	/** Its session's make was begun, so one may exist that the row doesn't name. */
	readonly making: boolean;
	readonly session: SessionId | null;
};

/** The writes of a start, each one commit. */
type StartingRows = {
	get(ctx: Ctx<PiRoamPrincipal>): Promise<Starting | undefined>;
	prepared(ctx: Ctx<PiRoamPrincipal>): Promise<void>;
	making(ctx: Ctx<PiRoamPrincipal>): Promise<void>;
	made(session: SessionId, ctx: Ctx<PiRoamPrincipal>): Promise<void>;
	working(ctx: Ctx<PiRoamPrincipal>): Promise<void>;
	/** Its machine is out of reach, and tried again. */
	away(problem: string, ctx: Ctx<PiRoamPrincipal>): Promise<void>;
	failed(problem: string, ctx: Ctx<PiRoamPrincipal>): Promise<void>;
};

/** Starts branch `branch`, from wherever an earlier run of it got to. */
export async function startBranch(
	branch: BranchId,
	rows: StartingRows,
	{ host }: Pick<ServerRuntime, "host">,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<void> {
	// An earlier run cut off by a reload may still be making the session: its make is waited for here.
	const lock = await processLock(`${branchesPlugin.name}:start:${branch}`, ctx);
	const patience = newPatience();
	try {
		for (let row = await rows.get(ctx); row !== undefined; row = await rows.get(ctx)) {
			let session = row.session;
			try {
				if (!row.prepared) {
					await prepare(row, ctx.abortSignal ?? new AbortController().signal);
					await rows.prepared(ctx);
				}
				if (session === null) {
					if (row.making) session = (await madeSession(row, ctx)) ?? null;
					else await rows.making(ctx);
					// Under a context nobody cancels: it either stands or was undone once this answers.
					session ??= await host
						.root((root) => makeSession(row, root), BACKGROUND_CONTEXT)
						.catch(async (error) => {
							// Refused only because the connection broke: this says so.
							await row.clone?.place();
							throw error;
						});
					await rows.made(session, ctx);
				}
				await nameSession(session, row, ctx);
				await deliver({ session, id: `start:${branch}`, text: row.prompt }, ctx);
				await rows.working(ctx);
			} catch (error) {
				if (ctx.abortSignal?.aborted) throw error;
				if (error instanceof Away) await rows.away(error.message, ctx);
				if (await patience(error, ctx)) continue;
				// A clone is cleaned up as a finished branch is.
				if (session === null && row.worktree !== "" && row.clone === undefined) {
					await removeWorktree(row.folder, row.worktree);
					await dropBranch(row.folder, row.gitBranch, row.base);
				}
				await rows.failed(wordsOf(error), ctx);
			}
			return;
		}
	} finally {
		await lock.release();
	}
}

/** Makes the worktree and sets it up, anew: no session worked in what a run cut off left there. */
async function prepare(row: Starting, signal: AbortSignal): Promise<void> {
	const { folder, worktree, gitBranch, base, setup, target, clone } = row;
	if (clone !== undefined) return clone.make(target, setup);
	if (worktree === "") return;
	const pidFile = `${worktree}.pid`;
	await endLeftover(pidFile);
	await removeWorktree(folder, worktree, signal);
	await dropBranch(folder, gitBranch, base);
	await addWorktree(folder, { path: worktree, commit: base, branch: gitBranch }, signal);
	const tmp = makeScratch(worktree);
	for (const command of setup) {
		const ran = await runCommand(command, { cwd: worktree, pidFile, signal, tmp });
		if (!ran.ok) throw new Error(`the setup command failed: ${command}\n${ran.reason}\n${ran.output}`.trim());
	}
	const missing = row.files.filter((file) => !existsSync(join(worktree, file)));
	if (missing.length > 0)
		throw new Error(
			`the new worktree lacks ${missing.join(", ")}, which the project's Repository settings give every coordinator (\`files\`): commit it, have \`setup\` make it, or take it out of \`files\``,
		);
}

async function makeSession(row: Starting, ctx: Ctx<PiRoamPrincipal>): Promise<SessionId> {
	// This device's one thing implements the machine interface.
	const device = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value as string as MachineId;
	const machine = row.clone === undefined ? device : (row.machine as MachineId);
	const folder = row.clone === undefined ? row.worktree || row.folder : await row.clone.place();
	const { workspace } = await makeWorkspace(
		await ctx.get(Things, {}),
		SessionWorkspace,
		{
			workspace: row.project,
			name: oneTimeName(row),
			input: {
				location: { kind: "folder", location: { machine, folder } },
				...(row.model === null ? {} : { model: row.model }),
			},
			by: { kind: "plugin", plugin: branchesPlugin.name },
		},
		ctx,
	);
	return sessionOf(workspace);
}

/** What a branch's session is called until its id is stored: a make takes no key, so a crash is undone by this name. */
const oneTimeName = ({ branch }: Starting) => `Branch ${branch}`;

/** The session a run cut off made for `row` without recording it. */
async function madeSession(row: Starting, ctx: Ctx<PiRoamPrincipal>): Promise<SessionId | undefined> {
	const project = await ctx.get(Workspace, { workspace: row.project });
	const children = await project.children.watch(ctx);
	await children.stop();
	const found = children.value.rows.find(
		({ kind, name }) => kind === SessionWorkspace.name && name === oneTimeName(row),
	);
	return found === undefined ? undefined : sessionOf(found.workspace);
}

/** Gives the session its branch's title; a name someone chose meanwhile stays. */
async function nameSession(session: SessionId, row: Starting, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	const workspace = await ctx.get(Workspace, { workspace: session });
	// The server has every tick.
	if (workspace.info.value.name === oneTimeName(row))
		await withTicks(workspace, "rename")!.setName({ name: row.title }, ctx);
}
