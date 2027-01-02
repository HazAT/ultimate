// What an agent is told of branches: its `list`, @ultimate's note on how things stand, and the chat of a finished branch. All
// of it stands in a transcript others read, so a private branch's words are left out (`readers.ts`).
import {
	type Ctx,
	contribute,
	type FacetHost,
	idOf,
	type PiRoamPrincipal,
	reportError,
	type SessionId,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { type Doing, GlobalNow, isStanding, NowParts, projectsHere } from "../agent/contract.server.ts";
import { type StandingId, StandingKind } from "../agent/contract.ts";
import { workerOnly } from "../shared/admit.ts";
import { isClosed, othersOpen } from "../shared/closed.ts";
import { duration } from "../shared/duration.ts";
import { unmarked } from "../shared/first-words.ts";
import { asksPeople } from "../shared/questions.ts";
import { nearest } from "../shared/things.ts";
import { ArchivedNow, chatOf } from "./chats.ts";
import { BranchStarter, Coordinators } from "./contract.server.ts";
import type { Branch, BranchId, Logged, RepositoryId } from "./contract.ts";
import { SETTLED_KEPT } from "./log.ts";
import { type Chat, LISTED, type Listed, refused, repositoryOf, type Said, Told } from "./own.ts";
import { branchesPlugin } from "./plugin.ts";
import { isPrivate, readersOf } from "./readers.ts";
import { seenBy } from "./sight.ts";
import { BranchesStore } from "./stored.ts";

type Root = Ctx<PiRoamPrincipal>;
type Host = ServerRuntime["host"];

/** The most a note names of those that landed. */
const LANDED = 3;

/** All a repository has: a page wants a number. */
const ALL = 1_000_000;

export function serveTold(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		Told,
		({ session }, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			return {
				list: (_args, ctx) =>
					runtime.value.host.root(async (root) => {
						const all = await toldTo(session, root);
						const branches = await listOf(session, all.slice(0, LISTED), runtime.value.host, root);
						const found = await repositoryOf(session, root);
						const background =
							found !== undefined && (await isStanding(session, runtime.value, root))
								? await (await root.get(BranchesStore, {})).lastChecks({ repository: found.repository }, root)
								: null;
						return { branches, more: all.length > LISTED, ...(background === null ? {} : { background }) };
					}, ctx),
				started: ({ session: other }, ctx) =>
					runtime.value.host.root(
						async (root) =>
							(await (await root.get(BranchesStore, {})).workedOn({ session: other }, root))?.branch
								.startedBy === session,
						ctx,
					),
				chat: ({ branch, after = 0, project }, ctx) =>
					runtime.value.host.root(async (root) => {
						const reader = project === undefined ? session : await ultimateOf(project, session, root);
						return chatFor(reader, session, branch, after, runtime.value.host, root);
					}, ctx),
			};
		},
		{
			admit: workerOnly("branches: only a session's own worker asks what its agent is told"),
		},
	);
	host.serve(Coordinators, ({ session }) => ({
		list: async (_args, root) =>
			(await toldTo(session, root))
				.filter(({ branch }) => !isFinished(branch))
				.map(({ branch, listed }) => ({
					branch: branch.branch,
					title: branch.title,
					session: branch.session,
					private: listed.private,
					state: branch.state,
					resting: isResting(branch),
					stopped: branch.stopped !== null || branch.problem !== "",
				})),
	}));
	host.serve(BranchStarter, ({ session }) => ({
		read: async (_args, root) =>
			(await (await root.get(BranchesStore, {})).workedOn({ session }, root))?.branch.startedBy || null,
	}));
	// Registries are read from an object's `self`.
	contribute(host, branchesPlugin.id("now"), (part) => {
		const runtime = part.registry(ServerRuntime);
		part.contribute(NowParts, {
			name: branchesPlugin.name,
			lines: (session, ctx) => linesFor(session, runtime.value.host, ctx),
			everywhere: underWay,
		});
	});
}

type ToldBranch = { readonly listed: Listed; readonly branch: Branch };

/** `told` as `session`'s `list` answers them: an unfinished one's reason also says that it waits for people. */
async function listOf(session: SessionId, told: ToldBranch[], host: Host, root: Root): Promise<Listed[]> {
	const waiting = await waitingIn((await repositoryOf(session, root))?.repository, root);
	const store = await root.get(BranchesStore, {});
	const branches: Listed[] = [];
	for (const { listed, branch } of told) {
		const people = listed.private || isFinished(branch) ? "" : await waitsForPeople(branch, waiting, host, root);
		// Only whose branch it is, or who started it, reads why the lander refused it.
		const refused =
			!listed.private && branch.last?.outcome === "failed" && (listed.yours || branch.startedBy === session);
		const output = refused ? await store.output({ submission: branch.last!.submission }, root) : "";
		branches.push({ ...listed, output, reason: [listed.reason, people].filter(Boolean).join("; ") });
	}
	return branches;
}

const FOR_YES = "waits for an owner's yes to land";
const FOR_ANSWER = "waits for people: it asked them something";

/** What `branch` waits for people with; empty: nothing, or it stopped, which its reason says. */
async function waitsForPeople(
	{ branch, session, stopped, problem }: Branch,
	waiting: ReadonlySet<BranchId>,
	host: Host,
	root: Root,
): Promise<string> {
	if (stopped !== null || problem !== "") return "";
	if (waiting.has(branch)) return FOR_YES;
	try {
		return session !== null && (await asksPeople(session, host, root)) ? FOR_ANSWER : "";
	} catch (error) {
		// One that can't be read holds up no other.
		root.abortSignal?.throwIfAborted();
		reportError(`branches: whether session ${session} waits for people`, error, root);
		return "";
	}
}

/** The branches of `repository` that wait for an owner's yes. */
async function waitingIn(repository: RepositoryId | undefined, root: Root): Promise<ReadonlySet<BranchId>> {
	if (repository === undefined) return new Set();
	const { items } = await (await root.get(BranchesStore, {})).queue.ofRepository.page({ repository }, ALL, root);
	return new Set(items.filter(({ state }) => state === "waiting").map(({ branch }) => branch));
}

const isFinished = ({ state }: Branch) => state === "landed" || state === "closed";

/** The branches `session`'s agent may see, newest first, each as it may be written in that session. */
async function toldTo(session: SessionId, root: Root): Promise<ToldBranch[]> {
	const found = await repositoryOf(session, root);
	if (found === undefined) return [];
	const store = await root.get(BranchesStore, {});
	const { items } = await store.stored.ofRepository.page({ repository: found.repository }, ALL, root);
	const readers = await readersOf(session, root);
	const seen = await seenBy({ kind: "agent", session }, false, root);
	const told: ToldBranch[] = [];
	const titles = new Map<string, string>();
	// Whom each waits for, which `seen` leaves out unless that one is seen too.
	const waitsFor = new Map(items.map(({ branch }) => [branch.branch, branch.waitsFor]));
	for (const row of items) {
		const branch = seen(row);
		if (branch === undefined) continue;
		const yours = branch.session === session;
		const { state, cleanup } = branch;
		if (isPrivate(readers, row)) {
			const none = {
				title: "",
				topic: "",
				gitBranch: "",
				session: "",
				reason: "",
				output: "",
				landed: "",
			};
			const listed = { ...none, branch: branch.branch, state, yours, cleanup: { ...cleanup, reason: "", work: "" } };
			told.push({ listed: { ...listed, private: true }, branch });
			continue;
		}
		titles.set(branch.branch, branch.title);
		told.push({
			listed: {
				branch: branch.branch,
				title: branch.title,
				topic: branch.topic,
				state,
				gitBranch: branch.gitBranch,
				session: branch.session ?? "",
				yours,
				reason: branch.problem || branch.stopped?.reason || (branch.last?.reason ?? ""),
				// `list` alone tells it, of those it names.
				output: "",
				landed: branch.last?.landed ?? "",
				cleanup,
				private: false,
			},
			branch,
		});
	}
	// Once it is known which others may be named here.
	for (const { listed, branch } of told) {
		const other = waitsFor.get(branch.branch);
		if (!other || listed.private || !isResting(branch)) continue;
		const title = titles.get(other);
		listed.reason = title === undefined ? "waits for another branch" : `waits for the branch "${title}"`;
	}
	return told.sort((a, b) => (a.branch.branch < b.branch.branch ? 1 : -1));
}

/** Whether `branch` waits for another one, and nothing about itself says more. */
const isResting = ({ waitsFor, stopped, state }: Branch) =>
	waitsFor !== null && stopped === null && state !== "starting";

/** The most branches a refusal names. */
const NAMED = 20;

/** How much of a chat is told at once, in characters; a longer entry comes alone, in full. */
const PART = 30_000;

/**
 * What was said in the finished branch `named` (its title, a part of that, or an id), for @ultimate in `session`; `asking`:
 * the session that gets it, that one or the global Ultimate's.
 */
async function chatFor(
	session: SessionId,
	asking: SessionId,
	named: string,
	after: number,
	host: Host,
	root: Root,
): Promise<Chat> {
	const ultimate = await ultimateAt(session, root);
	const own =
		ultimate && withTicks(await root.get(StandingKind.contract, { workspace: session, thing: ultimate }), "read");
	if (ultimate === undefined || own?.session.value !== session)
		throw refused("only @ultimate reads the chats of its project's finished branches");
	const { branch, title, state, session: of } = await namedOf(session, named, root);
	// Read before it is looked at who may: a landed branch's is of an earlier end.
	const concluded =
		state === "closed"
			? await (await root.get(BranchesStore, {})).note({ session: of as SessionId, reader: asking }, root)
			: null;
	const chat = await saidTo(session, of as SessionId, ultimate, host, root);
	// Last, whatever was said after it.
	if (concluded !== null) {
		const entry = (chat.at(-1)?.entry ?? 0) + 1;
		chat.push({ entry, at: concluded.at, who: "the note it was concluded with", text: concluded.note });
	}
	const all = chat.filter(({ entry }) => entry > after);
	// Who reads here can have changed meanwhile.
	await namedOf(session, branch, root);
	let size = 0;
	const cut = all.findIndex(({ text }, at) => {
		size += text.length;
		return size > PART && at > 0;
	});
	const said = cut < 0 ? all : all.slice(0, cut);
	return { title, state, session: of, said, ...(cut > 0 && { next: said.at(-1)!.entry }) };
}

/** The global Ultimate; `null` also while `ultimate.agent` is off. */
async function globalNow(root: Root) {
	try {
		return await (await root.get(GlobalNow, {}, { readyTimeout: 1_000 })).read({}, root);
	} catch {
		root.abortSignal?.throwIfAborted();
		return null;
	}
}

/** The session of `project`'s @ultimate, as whom the global one in `session` reads there. */
async function ultimateOf(project: WorkspaceId, session: SessionId, root: Root): Promise<SessionId> {
	if ((await globalNow(root))?.session !== session)
		throw refused("only Ultimate, the session above all projects, names a project");
	const found = (await projectsHere(root)).find((each) => each.project === project);
	if (!found?.ultimate) throw refused(`${project} is no project with an @ultimate`);
	return found.ultimate;
}

/**
 * What was said in branch's session `chat`, for @ultimate `ultimate` in `session`: as kept when it was archived, or now while
 * it is live. Refused while it is Private, somebody who may open @ultimate's session or its project may not read it (a
 * session made for these words stands there), or it is in another project, as Pi Roam does with a live one; an archived
 * one's copy only where owners alone may open both.
 */
async function saidTo(
	session: SessionId,
	chat: SessionId,
	ultimate: StandingId,
	host: Host,
	root: Root,
): Promise<Said[]> {
	const [state] = await (await root.get(Things, {})).archivedOf({ workspaces: [chat] }, root);
	if (state === undefined) throw refused("this branch's session was deleted, and its chat with it");
	const parentOf = async (workspace: SessionId) =>
		(await root.get(Workspace, { workspace })).info.value.parent ?? undefined;
	let place: WorkspaceId | undefined;
	let said: Said[] | undefined;
	if (state.archived) {
		const home = (await parentOf(session))!;
		const row = await (await root.get(ArchivedNow, {})).find({ place: home, session: chat }, root);
		place = row?.parent;
		const kept = await (await root.get(BranchesStore, {})).chat({ session: chat }, root);
		if (row !== null && kept?.archivedAt !== row.archivedAt)
			throw refused(
				"nothing is kept of this chat: its session was archived before chats were kept, was Private or didn't answer then, or was restored and archived again since. While a person has it restored from the archive, you can read it here",
			);
		said = kept?.said;
		// Who was let into the archived session alone, or kept out of it, nobody can ask: owners may open it all the same.
		if (
			kept !== null &&
			((await othersOpen(session, host, root)) || (place !== undefined && (await othersOpen(place, host, root))))
		)
			throw refused(
				"this branch's session is archived, and what was kept of it is read only where owners of this Pi alone may open this session and its project: nobody can tell any more who else could read it. While a person has it restored from the archive, you can read it here",
			);
	} else {
		said = (await chatOf(chat, root))?.said;
		if (said === undefined) throw refused("this branch's session is Private, so its chat is closed to you");
		place = await parentOf(chat);
		for (const reader of [session, place])
			if (reader !== undefined && (await isClosed({ session: chat, project: reader }, host, root)))
				throw refused(
					"somebody who reads here, or who may open this project, may not read this branch's chat, so nothing of it may stand here. Ask an owner to give them a role there, or to read it themselves",
				);
	}
	if (place === undefined || said === undefined || (await ultimateAt(place, root)) !== ultimate)
		throw refused("this branch's session is in another project now");
	return said;
}

/** The one finished branch `named` names for `session`'s agent; refused for none, several, or a private one. */
async function namedOf(session: SessionId, named: string, root: Root): Promise<Listed> {
	const all = (await toldTo(session, root)).map(({ listed }) => listed);
	const words = unmarked(named).toLowerCase();
	// A private one's title and session are empty here.
	const titled = all.filter(({ title }) => title.toLowerCase() === words);
	const byId = all.filter((listed) => listed.branch === named || listed.session === named);
	const found = [byId, titled, all.filter(({ title }) => words !== "" && title.toLowerCase().includes(words))].find(
		(some) => some.length > 0,
	);
	const [one] = found ?? [];
	if (one === undefined) throw refused(`there is no branch "${named}" here; \`list\` names them`);
	if (found!.length > 1) {
		const several = found!
			.slice(0, NAMED)
			.map(({ title, branch, state }) => `- "${title}" ${WORDS[state]}, ${branch}`);
		throw refused(`${found!.length} branches fit "${named}", name one by its id:\n${several.join("\n")}`);
	}
	if (one.private) throw refused("this branch is private: not everyone who reads here may open its session");
	if (one.state !== "landed" && one.state !== "closed")
		throw refused(
			`"${one.title}" isn't finished: read its session's answers with pi__agent_to_agent__messages__answer`,
		);
	return one;
}

/** The @ultimate in effect at `workspace`: the nearest there or above. */
async function ultimateAt(workspace: WorkspaceId, root: Root): Promise<StandingId | undefined> {
	const row = await nearest(workspace, StandingKind.name, "", root);
	return row && idOf(StandingKind, row);
}

const WORDS: Readonly<Record<Branch["state"], string>> = {
	starting: "starting",
	working: "working",
	submitted: "waits to land",
	landing: "landing now",
	landed: "landed",
	failed: "refused",
	closed: "concluded",
};

/** How the branches stand, for the note of @ultimate in `session`. */
async function linesFor(session: SessionId, host: Host, root: Root): Promise<string[]> {
	const repository = (await repositoryOf(session, root))?.repository;
	if (repository === undefined) return ["This project has no repository set up for coordinators' branches."];
	const all = await toldTo(session, root);
	const waiting = await waitingIn(repository, root);
	const open = all.filter(({ branch }) => !isFinished(branch));
	const lines: string[] = [];
	for (const { listed, branch } of open) {
		if (listed.private) {
			const state =
				branch.stopped !== null ? "stopped" : isResting(branch) ? "waits for another branch" : WORDS[listed.state];
			lines.push(`- private, not to be named here (branch ${listed.branch}): ${state}`);
			continue;
		}
		const people = await waitsForPeople(branch, waiting, host, root);
		const state =
			branch.stopped !== null || branch.problem !== ""
				? `stopped: ${listed.reason}; yours to settle now: conclude it, tell it what to do, or \`wait\``
				: people === FOR_YES
					? people
					: isResting(branch) && people === ""
						? `${listed.reason} and is woken when that is over`
						: branch.state === "failed"
							? `its landing was refused: ${listed.reason}; its session works on that`
							: people || WORDS[branch.state];
		lines.push(
			`- ${nameOf(listed)} ${state}, ${listed.session === "" ? "no session yet" : `session ${listed.session}`}`,
		);
	}
	const kept = all.filter(({ listed }) => listed.cleanup.state === "kept" && !listed.private);
	const landed = all
		.filter(({ listed }) => listed.state === "landed" && !listed.private)
		.sort((a, b) => (b.branch.last?.at ?? 0) - (a.branch.last?.at ?? 0));
	const closed = all.find(({ listed }) => listed.state === "closed" && !listed.private);
	return [
		lines.length === 0 ? "Coordinators at work: none." : `Coordinators at work:\n${lines.join("\n")}`,
		...(kept.length === 0
			? []
			: [
					`Finished but kept, with work that isn't on the target: ${kept.map(({ listed }) => nameOf(listed)).join("; ")}`,
				]),
		...(landed.length === 0
			? []
			: [
					`Landed last: ${landed
						.slice(0, LANDED)
						.map(({ listed }) => `"${listed.title}" ${listed.landed.slice(0, 7)}`)
						.join("; ")}`,
				]),
		...(closed === undefined ? [] : [`Concluded last without landing: "${closed.listed.title}"`]),
		...(await paceOf(repository, root)),
	];
}

/** How many of the last landings the lander's pace is read from. */
const PACED = 5;
/** Landings that take longer, at the median, are slow. */
const SLOW = 60_000;
/** Once people changed the checks while landings were slow, how much slower they have to grow again to be told of anew. */
const GROWN = 1.5;

/** The median time of `landed`, 0 for none. */
const medianOf = (landed: readonly { startedAt: number; endedAt: number }[]) =>
	landed.map(({ startedAt, endedAt }) => endedAt - startedAt).sort((a, b) => a - b)[Math.floor(landed.length / 2)] ??
	0;

/**
 * The line on slow landings, of the landings `settled` in the log, newest first, when the checks or the background checks
 * last changed at `changed` (0: never). Landings from before that change say nothing of the checks now. A change made
 * while landings were slow is what people decided about it: from then on only a median clearly above the one that change
 * left is told.
 */
export function slowness(
	changed: number,
	settled: readonly Pick<Logged, "outcome" | "steps" | "startedAt" | "endedAt">[],
): string | undefined {
	const timed = settled.filter(({ outcome, steps }) => outcome === "landed" && steps.length > 0);
	const since = timed.filter(({ startedAt }) => startedAt > changed);
	const before = timed.filter(({ startedAt }) => startedAt <= changed).slice(0, PACED);
	// Slow before the change, or so long ago that the log no longer reaches back to it.
	const decided =
		changed > 0 &&
		(before.length >= 3 ? medianOf(before) > SLOW : before.length === 0 && settled.length >= SETTLED_KEPT);
	const after = decided ? medianOf(since.slice(-PACED)) : 0;
	const landed = since.slice(0, PACED);
	const median = medianOf(landed);
	if (landed.length < 3 || median <= Math.max(SLOW, after * GROWN)) return undefined;
	const checks = new Map<number, number[]>();
	for (const { steps } of landed)
		for (const [at, step] of steps.filter(({ kind }) => kind === "check").entries())
			checks.set(at, [...(checks.get(at) ?? []), step.took]);
	const slowest = [...checks]
		.map(([at, times]) => ({ at, took: times.sort((a, b) => a - b)[Math.floor(times.length / 2)]! }))
		.filter(({ took }) => took >= 10_000)
		.sort((a, b) => b.took - a.took)
		.slice(0, 3)
		.map(({ at, took }) => `check ${at + 1} ${duration(took)}`);
	return `Landings are slow: ${duration(median)} at the median of the last ${landed.length}, by the lander's log${after === 0 ? "" : `, up from ${duration(after)} after the checks last changed`}${slowest.length === 0 ? "" : `; slowest: ${slowest.join(", ")}`}. Under a minute is the aim. Propose to the people here which checks to move to background checks (\`background\` in your repository settings): what each would no longer catch before landing, and how often it should run.`;
}

/**
 * What @ultimate should know of how fast the lander is: only when the median of its last landings since the checks last
 * changed took over a minute, with the slowest checks by their place; and the background checks while they fail.
 */
async function paceOf(repository: RepositoryId, root: Root): Promise<string[]> {
	const store = await root.get(BranchesStore, {});
	const changed = Math.max(
		0,
		...(await store.changed.ofRepository.page({ repository }, ALL, root)).items
			.filter(({ setting }) => setting === "checks" || setting === "background")
			.map(({ at }) => at),
	);
	const slow = slowness(changed, (await store.landings.settled.page({ repository }, ALL, root)).items);
	const lines = slow === undefined ? [] : [slow];
	const [last] = (await store.backgroundRuns.ofRepository.page({ repository }, 3, root)).items.filter(
		({ state }) => state === "passed" || state === "failed",
	);
	if (last?.state === "failed")
		lines.push(
			`Background checks fail since ${new Date(last.endedAt).toISOString()} at ${last.commit.slice(0, 7)}: ${last.reason}.`,
		);
	return lines;
}

/** What starts or lands now, in every project. */
const underWay = async (root: Root): Promise<Doing[]> =>
	(await (await root.get(BranchesStore, {})).underWay({}, root)).map(({ session, title }) => ({
		session,
		does: `its branch "${title}" is starting or landing`,
		cut: true,
	}));

/** With its label, unless that is only the title's own words (`labels.ts`). */
const nameOf = ({ title, topic }: Listed) => `"${title}"${title.includes(topic) ? "" : ` (${topic})`}`;
