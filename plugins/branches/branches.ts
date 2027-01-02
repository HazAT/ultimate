// The kind's methods for a session's agents: starting a branch and submitting one. Who calls comes from the link.
import { createHash } from "node:crypto";
import { join } from "node:path";
import {
	type Caller,
	type Ctx,
	forbidden,
	type PiRoamPrincipal,
	reportError,
	type SessionId,
	type ThingId,
	type ThingListRow,
	uuidv7,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { Machine, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import type { ConversationKey, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { type ServerRuntime, Things, WorkspaceKindOf } from "@earendil-works/pi-roam/v1/server";
import { machineAnswer, machineAvailable } from "@earendil-works/pi-roam/v1/server/environments";
import { listOffers } from "@earendil-works/pi-roam/v1/server/providers";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import type { MainModel } from "../agent/contract.server.ts";
import { agentsOf } from "../shared/agents.ts";
import { unmarked } from "../shared/first-words.ts";
import { refOf, run, tipOf } from "../shared/git.ts";
import { type HandedFile, handedText } from "../shared/handed.ts";
import { thingsAt } from "../shared/things.ts";
import type { Branch, BranchId, RepositoryId, Submitted, Waits, WhoInput } from "./contract.ts";
import { Away, CLONES, Clone, Refused } from "./elsewhere.ts";
import { isIn } from "./git.ts";
import { whoOf } from "./origin.ts";
import { refused, repositoryOf } from "./own.ts";
import { othersHere } from "./owners.ts";
import { whoUnlinked, withoutPaths } from "./plain.ts";
import { isPrivate, readersOf } from "./readers.ts";
import { asSeen } from "./sight.ts";
import { BranchesStore } from "./stored.ts";

/** The session whose agents `caller` is; the ticks give these methods to agents alone. */
function sessionOfCaller(caller: Caller): SessionId {
	if (caller.kind !== "agent") throw forbidden("branches: only a session's agent starts or submits a branch");
	return caller.session;
}

/** Said without the folder, which is not the agents' to know. */
const unreadable = (target: string) =>
	refused(`the target branch ${target} is missing, or the repository can't be read: tell the people here`);

/** The branch `session` works on, if it is one of `repository`. */
async function ownBranch(
	repository: RepositoryId,
	session: SessionId,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Branch | undefined> {
	const store = await ctx.get(BranchesStore, {});
	return (await store.branches.ofSession.page({ repository, session }, 1, ctx)).items[0];
}

type StartInput = {
	title: string;
	topic?: string;
	prompt: string;
	/** Read where its starter works, each given whole after the prompt. */
	files?: readonly HandedFile[];
	why: string;
	call: string;
	conversation?: ConversationKey;
	machine?: string;
};

/** Starts a branch of `repository` for `caller`'s session, in the server's `ctx`. */
export async function start(
	repository: RepositoryId,
	caller: Caller,
	{ title: given, topic = "", prompt, files = [], why, call, conversation, machine: asked }: StartInput,
	modelSet: MainModel,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Branch> {
	// It names a session, a commit and rows, which all show Markdown as it is typed.
	const title = unmarked(given) || given;
	const session = sessionOfCaller(caller);
	const store = await ctx.get(BranchesStore, {});
	const known = await store.started({ startedBy: session, call }, ctx);
	if (known !== null) return { ...withoutPaths(known), who: whoUnlinked(known) };
	const project = await projectOf(repository, session, ctx);
	const settings = await store.repository({ repository }, ctx);
	if (settings === null)
		throw refused(
			"this repository was removed: tell the people here; an owner sets one up again in the project's Repository settings",
		);
	const { folder, target, isolate, root, worktrees, prefix } = settings;
	const elsewhere = asked === undefined ? undefined : await machineOf(asked, caller, session, project, ctx);
	if (elsewhere !== undefined && !isolate)
		throw refused(
			"this project's branches work in its own folder on this device, not on another machine: start it without `machine`",
		);
	const branch = uuidv7() as string as BranchId;
	const name = `${slugOf(title)}-${branch.slice(-8)}`;
	const place = isolate
		? {
				gitBranch: `${prefix}${name}`,
				worktree: elsewhere ? `${CLONES}/${repository}/${name}` : join(worktrees || root, name),
				base: await tipOf(folder, target).catch(() => {
					throw unreadable(target);
				}),
			}
		: { gitBranch: "", worktree: "", base: "" };
	// The main conversation may be another one by the time there is something to tell.
	const main = conversation === undefined ? undefined : (await agentsOf(session, ctx))?.main.value;
	const who = conversation === undefined ? null : await originOf(session, conversation, call, ctx);
	const started = await store.start(
		{
			repository,
			project,
			branch,
			title,
			topic,
			conversation: conversation === undefined || conversation === main ? "" : conversation,
			prompt: handedText(prompt, files),
			...place,
			machine: elsewhere?.thing ?? "",
			machineName: elsewhere?.name ?? "",
			model: (await modelSet("coordinator", project, ctx, session)) ?? (await modelFor(session, project, ctx)),
			startedBy: session,
			// Nobody, where who is not known: no guess names a person.
			askedBy: who === null ? "" : askersIn(who),
			who,
			why,
			call,
		},
		ctx,
	);
	return { ...withoutPaths(started), who: whoUnlinked(started) };
}

/**
 * What the run of tool call `call` answered; `null` where that can't be read, as for a call that is no agent's tool call.
 * A branch starts all the same: its card leaves out who.
 */
async function originOf(
	session: SessionId,
	conversation: ConversationKey,
	call: string,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<WhoInput[] | null> {
	if (!/^\d+$/.test(call)) return null;
	try {
		const who = await whoOf(session, conversation, Number(call), ctx);
		// A branch's news names it as its words were read back, with a title its agent chose: only one this session started counts.
		const store = await ctx.get(BranchesStore, {});
		const started = async (other: string) =>
			(await store.workedOn({ session: other as SessionId }, ctx))?.branch.startedBy === session;
		for (const [at, input] of who.entries())
			if (input.kind === "branch" && !(await started(input.session))) who[at] = { ...input, session: "" };
		return who;
	} catch (error) {
		if (ctx.abortSignal?.aborted) throw error;
		reportError(`branches: what call ${call} of session ${session} answered`, error, ctx);
		return null;
	}
}

/** The people whose own words `who` holds, by their names then, for the landing's card. */
const askersIn = (who: readonly WhoInput[]) =>
	[
		...new Set(
			who
				.filter(({ kind, name }) => (kind === "typed" || kind === "answer" || kind === "passed") && name !== "")
				.map(({ name }) => name),
		),
	].join(", ");

/**
 * The machine named `asked` (or with that id) in effect at `project`, where `caller`'s agents may work by Pi Roam's own
 * rule; `undefined` for This device.
 */
async function machineOf(
	asked: string,
	caller: Caller,
	session: SessionId,
	project: WorkspaceId,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<{ readonly thing: ThingId; readonly name: string } | undefined> {
	const all = await ctx.get(Things, {});
	const found: ThingListRow[] = [];
	for (const row of await thingsAt(project, Machine.name, "", ctx))
		if ((row.thing === asked || row.name === asked) && !row.hidden)
			if (machineAvailable(caller, await machineAnswer(all, session, row.thing, caller, ctx))) found.push(row);
	const [one, another] = found;
	if (one === undefined) throw refused(`there is no machine “${asked}” here that you may work on`);
	if (another !== undefined) throw refused(`several machines here are called “${asked}”: give its id`);
	return one.kind === ThisDevice.name ? undefined : one;
}

/** The project `repository` lives in; refused unless it is the one in effect at `session`. */
async function projectOf(
	repository: RepositoryId,
	session: SessionId,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<WorkspaceId> {
	const found = await repositoryOf(session, ctx);
	if (found?.repository !== repository)
		throw refused("this repository is not your session's: use the one in effect here, or tell the people here");
	if (!(await isProject(found.place, ctx)))
		throw refused("this repository was moved out of its project: tell the people here");
	return found.place;
}

export async function isProject(workspace: WorkspaceId, ctx: Ctx<PiRoamPrincipal>): Promise<boolean> {
	return (await ctx.get(WorkspaceKindOf, { workspace })).kind.value === Project.name;
}

/** `session`'s model where new sessions in `project` are offered it; else `null`, the project's default. */
async function modelFor(
	session: SessionId,
	project: WorkspaceId,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<ModelChoice | null> {
	const model = (await agentsOf(session, ctx))?.model.value ?? null;
	if (model === null) return null;
	const offered = await ctx.get(SessionModels, { workspace: project, agents: "new" });
	return (await listOffers(offered, model, ctx)) ? model : null;
}

function slugOf(title: string): string {
	const words = title.toLowerCase().replace(/[^a-z0-9]+/g, "-");
	return words.slice(0, 40).replace(/^-+|-+$/g, "") || "branch";
}

/** Queues what `caller`'s branch committed, in the server's `ctx`. */
export async function submit(
	repository: RepositoryId,
	caller: Caller,
	{ divergence, call, at }: { divergence: string; call: string; at?: { conversation: string; toolCall: string } },
	host: ServerRuntime["host"],
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Submitted> {
	const session = sessionOfCaller(caller);
	const store = await ctx.get(BranchesStore, {});
	const mine = await ownBranch(repository, session, ctx);
	const settings = await store.repository({ repository }, ctx);
	if (mine === undefined || settings === null)
		throw refused(
			"your session is no branch of this repository: only a branch submits, and only itself. Hand the change to a branch with `start`",
		);
	const { branch, worktree, gitBranch } = mine;
	const known = await store.submitted({ branch, call }, ctx);
	if (known !== null) return known;
	if (worktree === "")
		throw refused("there is nothing to land: you work in the project's own folder. Conclude when the task is done");
	if (mine.cleanup.state === "done")
		throw refused(
			"your worktree and git branch were removed after you finished, so nothing is left to land. Tell whoever started you what is still to do",
		);
	const { folder, target } = settings;
	const where = await store.where({ branch }, ctx);
	const clone = where === null ? undefined : new Clone(host, where, ctx);
	const inIt = (args: string[]) => (clone === undefined ? run(worktree, args) : clone.git(args).catch(notBrought));
	const { out: on } = await inIt(["symbolic-ref", "--quiet", "--short", "HEAD"]);
	if (on !== gitBranch) throw refused(`your worktree is on ${on || "no branch"}: check out ${gitBranch} first`);
	const { out: dirty, code, err } = await inIt(["status", "--porcelain"]);
	if (code !== 0) throw new Error(`git status failed: ${err || `exit ${code}`}`);
	if (dirty !== "")
		throw refused(
			`your worktree has changes that aren't committed:\n${dirty.slice(0, 2_000)}\nCommit them, or take out what shouldn't land, then submit again`,
		);
	const nothing = () =>
		refused(
			`nothing to land: ${target} has all your commits. Commit your work first, or \`conclude\` if nothing should land`,
		);
	if (clone !== undefined && (await inIt(["rev-parse", refOf(gitBranch)])).out === where?.base) throw nothing();
	const commit = await (clone === undefined
		? tipOf(worktree, gitBranch)
		: clone.bringBack((taken) => store.taken({ branch, commit: taken }, ctx)).catch(notBrought));
	const landed = await isIn(folder, commit, target).catch(() => {
		throw unreadable(target);
	});
	if (landed) throw nothing();
	const approval = await othersHere(ctx);
	const { conversation, toolCall: id } = at ?? { conversation: "", toolCall: "" };
	// Some models give longer ids than a request takes; its card then stands below the run instead of the call.
	const toolCall = id.length > 400 ? createHash("sha256").update(id).digest("hex") : id;
	const submitted = await store.submit(
		{ branch, call, conversation, toolCall, commit, target, divergence, approval },
		ctx,
	);
	if (submitted === null)
		throw refused(
			"an earlier submission of yours is still landing, or your branch is being cleaned up. Don't submit again: end your turn, and a message wakes you if it doesn't land",
		);
	return submitted;
}

/** Refuses a submission whose commits did not get here; git's own words name paths. */
function notBrought(error: unknown): never {
	if (error instanceof Away) throw refused("your machine could not be reached from here just now: submit again");
	if (error instanceof Refused) throw refused(error.message);
	reportError("branches: taking over a branch's commits", error);
	throw refused(
		"your commits could not be taken over to this Pi's device: git refused them. Look at them with `git fsck`",
	);
}

/** Ends a branch that won't land, for a person with Finish or an agent of its session or its starter's, in the server's `ctx`. */
export async function conclude(
	repository: RepositoryId,
	caller: Caller,
	{ branch: named, note }: { branch?: BranchId; note: string },
	edit: boolean,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Branch> {
	const store = await ctx.get(BranchesStore, {});
	const session = caller.kind === "agent" ? caller.session : undefined;
	const mine = session === undefined ? undefined : await ownBranch(repository, session, ctx);
	const branch = named === undefined ? mine : await seenBranch(repository, caller, named, edit, ctx);
	if (branch === undefined)
		throw refused(
			named === undefined
				? "your session is no branch: name one"
				: "there is no such branch: `list` names those you see",
		);
	const own = session !== undefined && branch.session === session;
	const starter = session !== undefined && branch.startedBy === session;
	if (session !== undefined && !own && !starter)
		throw refused(
			"your session neither is this branch nor started it, and only those two may: ask the session that started it",
		);
	const concluded = await store.conclude({ branch: branch.branch, note, quiet: starter }, ctx);
	if (!own && concluded.state === "closed" && branch.state !== "closed" && branch.session !== null)
		await stop(branch.session, ctx);
	return answered(repository, caller, concluded, edit, ctx);
}

/** Has `caller`'s branch, or one its session started, wait for another it may see, in the server's `ctx`. */
export async function wait(
	repository: RepositoryId,
	caller: Caller,
	{ branch: named, for: other }: { branch?: BranchId; for: BranchId },
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Waits> {
	const session = sessionOfCaller(caller);
	const store = await ctx.get(BranchesStore, {});
	const mine = await ownBranch(repository, session, ctx);
	const branch = named === undefined ? mine : await seenBranch(repository, caller, named, false, ctx);
	if (branch === undefined)
		throw refused(
			named === undefined
				? "your session is no branch: name one"
				: "there is no such branch: `list` names those you see",
		);
	const own = branch.session === session;
	if (!own && branch.startedBy !== session)
		throw refused(
			"your session neither is this branch nor started it, and only those two may: ask the session that started it",
		);
	if ((await seenBranch(repository, caller, other, false, ctx)) === undefined)
		throw refused(
			"you see no such branch to wait for. If you know that there is one, end your turn and say so: whoever started you can have you wait for it",
		);
	const waits = await store.wait({ branch: branch.branch, for: other, own }, ctx);
	// The answer is written down where others read it.
	const row = waits.waiting ? null : await store.branch({ repository, branch: other }, ctx);
	if (row === null || !isPrivate(await readersOf(session, ctx), row)) return waits;
	return { waiting: false, reason: "it is over" };
}

/** Leaves whoever started `caller`'s branch a note, in the server's `ctx`. */
export async function tell(
	repository: RepositoryId,
	caller: Caller,
	{ text, call }: { text: string; call: string },
	ctx: Ctx<PiRoamPrincipal>,
): Promise<null> {
	const session = sessionOfCaller(caller);
	const store = await ctx.get(BranchesStore, {});
	const mine = await ownBranch(repository, session, ctx);
	if (mine === undefined)
		throw refused(
			"your session is no branch of this repository: only a branch leaves a note, for whoever started it. Say it in your answer, or send the session a message",
		);
	if (text.trim() === "") throw refused("the note is empty");
	return store.tell({ branch: mine.branch, call, text: text.trim() }, ctx);
}

/** `branch`, just changed by `caller`, as they get it. */
export async function answered(
	repository: RepositoryId,
	caller: Caller,
	branch: Branch,
	edit: boolean,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Branch> {
	const seen = await seenBranch(repository, caller, branch.branch, edit, ctx);
	const answer = seen ?? { ...withoutPaths(branch), startedBy: "" as SessionId, who: whoUnlinked(branch) };
	// An agent writes the answer down where others read it.
	const row =
		caller.kind === "agent"
			? await (await ctx.get(BranchesStore, {})).branch({ repository, branch: branch.branch }, ctx)
			: null;
	if (caller.kind !== "agent" || row === null || !isPrivate(await readersOf(caller.session, ctx), row)) return answer;
	return { ...answer, cleanup: { ...answer.cleanup, reason: "", work: "" } };
}

/** Branch `branch` of `repository` as `caller` gets it; `undefined` for one that isn't there or isn't theirs to see. */
export async function seenBranch(
	repository: RepositoryId,
	caller: Caller,
	branch: BranchId,
	edit: boolean,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Branch | undefined> {
	const row = await (await ctx.get(BranchesStore, {})).branch({ repository, branch }, ctx);
	return row === null ? undefined : asSeen(row, caller, edit, ctx);
}

/** Stops what session `session` still does; its cleanup waits until it is idle either way. */
async function stop(session: SessionId, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	try {
		const [found] = await (await ctx.get(Things, {})).archivedOf({ workspaces: [session] }, ctx);
		if (found?.archived === false) await (await ctx.get(SessionControl, { session })).stop({}, ctx);
	} catch (error) {
		// Idle already, and archived by its cleanup.
		const [found] = await (await ctx.get(Things, {})).archivedOf({ workspaces: [session] }, ctx);
		if (found?.archived === false) reportError(`branches: stopping concluded session ${session}`, error, ctx);
	}
}
