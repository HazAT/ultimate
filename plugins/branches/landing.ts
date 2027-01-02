// The lander: one submission at a time per repository, as a job that runs again after a crash or a reload. Git's real
// state is read before each step, and only the last step, a fast-forward to the merge it made, touches the target. A
// check a reload cut off runs on, and the next run goes on with it.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { Ctx, PiRoamPrincipal, SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { processLock } from "@earendil-works/pi-roam/v1/server";
import { answer, git, tipOf } from "../shared/git.ts";
import { freshScratch, makeScratch } from "../shared/scratch.ts";
import { type Approval, digestOf, NOBODY } from "./approval.ts";
import { line, plain } from "./asking.ts";
import { endLeftover, lastingAt, runCommand } from "./command.ts";
import { type Check, type Outcome, type Step, type SubmissionId, unnamedLanding } from "./contract.ts";
import { addWorktree, fastForward, isIn, mergeInto, push, removeWorktree } from "./git.ts";
import { whileMoving } from "./landing-lock.ts";
import { isOwner, othersHere } from "./owners.ts";
import { UNAGREED } from "./plain.ts";
import { branchesPlugin } from "./plugin.ts";
import { wordsOf } from "./reports.ts";

/** How often a landing starts over because the target moved: another program's lander may have a whole queue to land first. */
const ATTEMPTS = 10;

/** How often a running check looks whether the target moved, in ms. */
const LOOK = 2_000;

/** A submission taken from the queue, with what its landing needs of its branch and repository. */
export type Landing = {
	readonly submission: SubmissionId;
	readonly commit: string;
	readonly target: string;
	/** The commit an earlier run was about to move the target to; empty before that. */
	readonly merged: string;
	readonly title: string;
	readonly divergence: string;
	readonly session: SessionId;
	readonly project: WorkspaceId;
	readonly folder: string;
	/** The git folder every worktree of the repository shares: what names the repository's locks, and where the landers' is. */
	readonly common: string;
	/** The plugin's folder for this repository. */
	readonly root: string;
	readonly checks: readonly Check[];
	readonly setup: readonly string[];
	/** The remote the target is pushed to afterwards; empty: none. */
	readonly push: string;
	/** Run in `folder` after that; empty: none. */
	readonly after: string;
};

/** How a landing ended; a failure with the end of a command's output, if one ran. */
export type Landed =
	| {
			readonly kind: "landed";
			readonly commit: string;
			readonly push: Outcome["push"];
			/** Why the command after it failed, with the end of its output; empty: it ran, or there is none. */
			readonly after?: string;
	  }
	| { readonly kind: "failed"; readonly reason: string; readonly output: string };

/** What an owner was asked and said about a submission, if one has to be, and what they would be asked now. */
export type Standing = { readonly approval: Approval | undefined; readonly digest: string };

/** The queue as the lander uses it, each write one commit. */
type Queue = {
	/** Takes the first submission; one a run cut off held comes again. */
	next(ctx: Ctx<PiRoamPrincipal>): Promise<Landing | undefined>;
	/** Shows `step`, with the commit about to land; answers whether the submission is still there. */
	step(submission: SubmissionId, step: string, merged: string, ctx: Ctx<PiRoamPrincipal>): Promise<boolean>;
	/** Records that the target has `commit`, before `step`; answers as `step` does. */
	moved(submission: SubmissionId, step: string, commit: string, ctx: Ctx<PiRoamPrincipal>): Promise<boolean>;
	/** What an owner was asked and agreed to, if one has to, and what they would have to agree to now (`digestOf`). */
	standing(submission: SubmissionId, ctx: Ctx<PiRoamPrincipal>): Promise<Standing | undefined>;
	/** Whether somebody of its project may not open its session now (`isClosed`). */
	closed(landing: Landing, ctx: Ctx<PiRoamPrincipal>): Promise<boolean>;
	/** Takes it out of the lander's queue until an owner agrees. */
	hold(submission: SubmissionId, ctx: Ctx<PiRoamPrincipal>): Promise<void>;
	settle(submission: SubmissionId, landed: Landed, ctx: Ctx<PiRoamPrincipal>): Promise<void>;
	readonly log: Log;
};

/** The log's words of a landing (`log.ts`). None of them ever throws: a landing doesn't depend on its log. */
export type Log = {
	/** A try begins: what it will do. */
	begin(submission: SubmissionId, steps: readonly Planned[], ctx: Ctx<PiRoamPrincipal>): Promise<void>;
	/** The next step begins, so the one before it passed. */
	at(submission: SubmissionId, step: Planned, ctx: Ctx<PiRoamPrincipal>): Promise<void>;
	/** What the command of the step under way printed. */
	said(submission: SubmissionId, output: string, ctx: Ctx<PiRoamPrincipal>): Promise<void>;
};
type Planned = Pick<Step, "kind" | "command">;

const stepOf = (kind: Step["kind"], command = ""): Planned => ({ kind, command });

/** What landing `landing` takes; setup commands come in only where the lander's worktree is made anew. */
const planOf = ({ checks, push }: Landing): Planned[] => [
	stepOf("prepare"),
	stepOf("merge"),
	...checks.map(({ command }) => stepOf("check", command)),
	stepOf("move"),
	...(push === "" ? [] : [stepOf("push")]),
];

/** How long the command after a landing may run, in minutes: it holds up the next landing. */
const AFTER_MINUTES = 10;

type Failed = Extract<Landed, { kind: "failed" }>;
const failed = (reason: string, output = ""): Failed => ({ kind: "failed", reason, output });

/** Lands the submissions of `queue` until none waits. */
export async function landAll(queue: Queue, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	for (let landing = await queue.next(ctx); landing; landing = await queue.next(ctx)) {
		let landed: Landed | undefined;
		try {
			landed = await withLander(landing, ctx, async () =>
				afterwards(landing!, await landAndPush(landing!, queue, ctx), ctx),
			);
		} catch (error) {
			if (ctx.abortSignal?.aborted) throw error;
			landed = failed(wordsOf(error));
		}
		if (landed !== undefined) await queue.settle(landing.submission, landed, ctx);
	}
}

/**
 * Runs `fn` as the one lander of a repository on this machine: a run cut off by a reload may still be ending, and
 * another project or Pi may use the same repository.
 */
export async function withLander<T>(
	{ common }: Pick<Landing, "common">,
	ctx: Ctx<PiRoamPrincipal>,
	fn: () => Promise<T>,
): Promise<T> {
	const lock = await processLock(`${branchesPlugin.name}:land:${common}`, ctx);
	try {
		return await fn();
	} finally {
		await lock.release();
	}
}

/** The worktree landings of a repository are tried in. */
export const integrationIn = (root: string) => join(root, "landing");

/**
 * Runs the owner's command after `landed`, in the repository's folder, where git just moved the files. A run after a crash
 * may run it again. Its failure leaves the landing as it is.
 */
async function afterwards(landing: Landing, landed: Landed | undefined, ctx: Ctx<PiRoamPrincipal>) {
	if (landed?.kind !== "landed" || landing.after === "") return landed;
	const signal = ctx.abortSignal ?? new AbortController().signal;
	const pidFile = join(landing.root, "after.pid");
	await endLeftover(pidFile);
	const ran = await runCommand(landing.after, { cwd: landing.folder, pidFile, signal, minutes: AFTER_MINUTES });
	return ran.ok ? landed : { ...landed, after: `${ran.reason}${ran.output && `\n\n${ran.output.slice(-1_500)}`}` };
}

/** Lands `landing`, then pushes the target if the owner wants that; a push that fails leaves it landed. */
async function landAndPush(landing: Landing, queue: Queue, ctx: Ctx<PiRoamPrincipal>): Promise<Landed | undefined> {
	const landed = await land(landing, queue, ctx);
	if (typeof landed !== "string") return landed;
	const { submission, folder, target, push: remote } = landing;
	if (remote === "") return { kind: "landed", commit: landed, push: { state: "none", reason: "" } };
	// Landed by a run cut off before it pushed: the settings may be others by now.
	if (!(await agreed(landing, await queue.standing(submission, ctx), ctx)))
		return { kind: "landed", commit: landed, push: { state: "failed", reason: UNAGREED } };
	// A run after a crash finds it landed and pushes again: the same push changes nothing.
	if (!(await queue.moved(submission, `pushing ${target} to ${remote}`, landed, ctx))) return undefined;
	await queue.log.at(submission, stepOf("push"), ctx);
	const signal = ctx.abortSignal ?? new AbortController().signal;
	const reason = await push(folder, { remote, commit: landed, target }, signal);
	return { kind: "landed", commit: landed, push: { state: reason === "" ? "pushed" : "failed", reason } };
}

/** Whether `landing` is what an owner was asked about, as things stand in `now`, or nobody has to be. */
async function agreed(landing: Landing, now: Standing | undefined, ctx: Ctx<PiRoamPrincipal>): Promise<boolean> {
	if (now === undefined) return false;
	if (now.approval === undefined) return !(await othersHere(ctx));
	return now.approval.digest === now.digest && now.digest === digestOf(landing);
}

/**
 * Whether `landing` may run commands and land now: nobody but owners has a role in the Pi, or one
 * who is an owner at this moment agreed to exactly this. "gone" when it isn't in the queue any more.
 */
async function lookAt(
	landing: Landing,
	queue: Queue,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<"clear" | "unagreed" | "gone"> {
	const now = await queue.standing(landing.submission, ctx);
	if (now === undefined) return "gone";
	if (!(await agreed(landing, now, ctx))) return "unagreed";
	if (now.approval === undefined) return "clear";
	const { by } = now.approval;
	return by !== NOBODY && (await isOwner(by, ctx)) ? "clear" : "unagreed";
}

/**
 * What the target's history says of `landing`, for good and wherever it is pushed. Of one whose session is `closed` to
 * somebody no word, not even its git branch, which is named after the title.
 */
const messageOf = ({ title, divergence, target }: Landing, closed: boolean) =>
	closed ? unnamedLanding(target) : `${line(title)}\n\nHow it differs from the task: ${plain(divergence)}`;

/** Lands `landing`, answering its commit; `undefined` when it left the queue (an owner is asked, or it is gone). */
async function land(landing: Landing, queue: Queue, ctx: Ctx<PiRoamPrincipal>): Promise<string | Failed | undefined> {
	const { submission, commit, target, folder, common, root } = landing;
	const signal = ctx.abortSignal ?? new AbortController().signal;
	const pidFile = join(root, "landing.pid");
	// Moved already, by a run cut off before it could record it, or by hand.
	if (landing.merged !== "" && (await isIn(folder, landing.merged, target, signal))) return landing.merged;
	if (await isIn(folder, commit, target, signal)) return commit;
	const integration = integrationIn(root);
	const { log } = queue;
	for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
		const look = await lookAt(landing, queue, ctx);
		if (look === "unagreed") await queue.hold(submission, ctx);
		if (look !== "clear") return undefined;
		const base = await tipOf(folder, target, signal);
		const going = await goingOn(landing, { pidFile, integration, base }, signal);
		// What the merge under way says of the branch: words, or none (`messageOf`).
		const closed = going?.closed ?? (await queue.closed(landing, ctx));
		let merged = going?.merged ?? "";
		if (going === undefined) {
			if (!(await queue.step(submission, "preparing", "", ctx))) return undefined;
			await log.begin(submission, planOf(landing), ctx);
			await log.at(submission, stepOf("prepare"), ctx);
			const unprepared = await prepare(landing, integration, base, pidFile, signal, async (command) => {
				await log.at(submission, stepOf("setup", command), ctx);
				return (output) => log.said(submission, output, ctx);
			});
			if (unprepared !== undefined) return unprepared;
			if (!(await queue.step(submission, "merging", "", ctx))) return undefined;
			await log.at(submission, stepOf("merge"), ctx);
			const conflicts = await mergeInto(integration, commit, messageOf(landing, closed), signal);
			if (conflicts.length > 0)
				return failed(
					`it conflicts with ${target} in ${conflicts.join(", ")}. Merge ${target} into your branch, resolve the conflicts, commit and submit again`,
				);
			merged = await git(integration, ["rev-parse", "HEAD"], signal);
		}
		let behind = false;
		for (const [index, { command: check, minutes }] of landing.checks.entries()) {
			if (going !== undefined && index < going.check) continue;
			if (going?.check !== index) {
				if (!(await queue.step(submission, `checking: ${check}`, "", ctx))) return undefined;
				await log.at(submission, stepOf("check", check), ctx);
			}
			// A reload of this plugin leaves it running, for the next run to go on with (`goingOn`).
			const lasting = { about: JSON.stringify({ submission, base, merged, closed, check: index }) };
			const ran = await whileAt(base, landing, signal, (either) =>
				runCommand(check, {
					cwd: integration,
					pidFile,
					signal: either,
					minutes,
					lasting,
					tmp: makeScratch(integration),
				}),
			);
			if (ran === undefined) {
				behind = true;
				break;
			}
			await log.said(submission, ran.output, ctx);
			if (!ran.ok) return failed(`the check failed: ${check} (${ran.reason})`, ran.output);
			const changed = await git(integration, ["status", "--porcelain", "--untracked-files=no"], signal);
			if (changed !== "" || (await git(integration, ["rev-parse", "HEAD"], signal)) !== merged)
				return failed(`the check changed tracked files: ${check}`, changed);
		}
		if (behind) continue;
		if (!(await queue.step(submission, `moving ${target}`, merged, ctx))) return undefined;
		await log.at(submission, stepOf("move"), ctx);
		const ended = await whileMoving(common, signal, async () => {
			if ((await tipOf(folder, target, signal)) !== base) return "behind";
			// Here, as the lock may have taken long to get. An owner is asked once it is free again.
			const last = await lookAt(landing, queue, ctx);
			if (last !== "clear") return last;
			// Closed to somebody during the checks: merged again, without its words.
			if (!closed && (await queue.closed(landing, ctx))) return "behind";
			signal.throwIfAborted();
			const moved = await fastForward(folder, { integration, commit: merged, target });
			if (moved.moved) return "moved";
			return (await tipOf(folder, target, signal)) === base ? failed(moved.reason) : "behind";
		});
		if (ended === "moved") return merged;
		if (ended === "behind") continue;
		if (ended === "unagreed") await queue.hold(submission, ctx);
		return typeof ended === "string" ? undefined : ended;
	}
	return failed(`${target} moved during each of ${ATTEMPTS} attempts. Submit again`);
}

/**
 * Where a run cut off by a reload left `landing`: the merge it checks and the check under way, still running. Anything
 * else left running from before is ended.
 */
async function goingOn(
	{ submission, checks }: Landing,
	{ pidFile, integration, base }: { pidFile: string; integration: string; base: string },
	signal: AbortSignal,
): Promise<{ merged: string; closed: boolean; check: number } | undefined> {
	const left = lastingAt(pidFile);
	let about: { submission?: string; base?: string; merged?: string; closed?: boolean; check?: number } = {};
	try {
		about = JSON.parse(left?.about ?? "{}");
		// biome-ignore lint/plugin/silent-catch: a note an older run left in another shape is no run to go on with: it is ended below.
	} catch {}
	const { merged = "", closed = false, check = -1 } = about;
	const same =
		left !== undefined &&
		about.submission === submission &&
		about.base === base &&
		checks[check]?.command === left.command &&
		existsSync(integration) &&
		(await answer(integration, ["rev-parse", "--verify", "--quiet", "HEAD"], signal)) === merged;
	if (same) return { merged, closed, check };
	await endLeftover(pidFile);
	return undefined;
}

/**
 * What `check` answers; `undefined` once the target left `base`: it is stopped then, as its result would count for
 * nothing. A check may wait long for another lander's, whose landing is what moves the target.
 */
async function whileAt<T>(
	base: string,
	{ folder, target }: Landing,
	signal: AbortSignal,
	check: (signal: AbortSignal) => Promise<T>,
): Promise<T | undefined> {
	const moved = new AbortController();
	const timer = setInterval(() => {
		// A look that fails says nothing: the one before the move decides.
		tipOf(folder, target).then(
			(tip) => tip !== base && moved.abort(),
			() => {},
		);
	}, LOOK);
	try {
		return await check(AbortSignal.any([signal, moved.signal]));
	} catch (error) {
		if (signal.aborted || !moved.signal.aborted) throw error;
		return undefined;
	} finally {
		clearInterval(timer);
	}
}

/**
 * Puts the integration worktree on `base` with nothing of an earlier landing but ignored files (installed packages).
 * It is made anew, and set up, when there is none, its setup changed or never ended, or git can't reset it.
 */
export async function prepare(
	{ folder, setup }: Pick<Landing, "folder" | "setup">,
	integration: string,
	base: string,
	pidFile: string,
	signal: AbortSignal,
	setsUp: (command: string) => Promise<(output: string) => Promise<void>>,
): Promise<Failed | undefined> {
	const ready = `${integration}.ready`;
	const wanted = JSON.stringify(setup);
	if (existsSync(integration) && existsSync(ready) && readFileSync(ready, "utf8") === wanted) {
		try {
			// Each landing and each background run starts with an empty one: what the last left there would only grow.
			await freshScratch(integration);
			return await reset(integration, base, signal);
		} catch {
			signal.throwIfAborted();
		}
	}
	await rm(ready, { force: true });
	await removeWorktree(folder, integration, signal);
	await addWorktree(folder, { path: integration, commit: base }, signal);
	const tmp = makeScratch(integration);
	for (const command of setup) {
		const said = await setsUp(command);
		const ran = await runCommand(command, { cwd: integration, pidFile, signal, tmp });
		await said(ran.output);
		if (!ran.ok) return failed(`the setup command failed: ${command} (${ran.reason})`, ran.output);
	}
	await reset(integration, base, signal);
	writeFileSync(ready, wanted);
	return undefined;
}

/** Removes worktree `tried`, one `prepare` made, with its mark. */
export async function removeTried(folder: string, tried: string): Promise<void> {
	await removeWorktree(folder, tried);
	await rm(`${tried}.ready`, { force: true });
}

async function reset(integration: string, base: string, signal: AbortSignal): Promise<undefined> {
	await git(integration, ["reset", "--quiet", "--hard"], signal);
	await git(integration, ["checkout", "--quiet", "--force", "--detach", base], signal);
	await git(integration, ["clean", "--quiet", "-ffd"], signal);
	return undefined;
}
