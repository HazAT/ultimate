// The server side: the repository kind over the plugin's store, and the cleanup of a deleted session.
import { mkdir, realpath } from "node:fs/promises";
import {
	type Caller,
	type Ctx,
	callerKeyOf,
	constant,
	contribute,
	defineFacet,
	type PiRoamPrincipal,
	type SessionId,
	type ThingId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import {
	callerOf,
	OneThing,
	People,
	ServerRuntime,
	serveRequestTypes,
	Things,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import { checkMachine, machineAnswer } from "@earendil-works/pi-roam/v1/server/environments";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { MainModels, ultimateAt } from "../agent/contract.server.ts";
import { agentsOf } from "../shared/agents.ts";
import { isClosed } from "../shared/closed.ts";
import { repositoryAt } from "../shared/git.ts";
import { insidePath } from "../shared/handed.ts";
import { sweepScratch } from "../shared/scratch.ts";
import { nameOf } from "./asking.ts";
import { removeBackground } from "./background.ts";
import { answered, conclude, isProject, seenBranch, start, submit, tell, wait } from "./branches.ts";
import { serveChats } from "./chats.ts";
import { RepositoryConfiguring } from "./contract.server.ts";
import {
	type Background,
	type BackgroundRun,
	type BackgroundState,
	type BranchId,
	CHECK_MINUTES,
	type CheckInput,
	type ListsBefore,
	type Logged,
	NO_BACKGROUND,
	PREFIX,
	type RepositoryChanges,
	type RepositoryId,
	type RepositoryInput,
	RepositoryKind,
	type RepositorySettings,
} from "./contract.ts";
import { checkBranch, checkPrefix, checkRemote } from "./git.ts";
import { OnGithub, serveGithub } from "./github.ts";
import { LandedIcon, serveIcon } from "./icon.ts";
import { serveLanded } from "./landed-files.ts";
import { serveLines } from "./landed-lines.ts";
import { integrationIn, removeTried, withLander } from "./landing.ts";
import { refused } from "./own.ts";
import { serveOwnCommits } from "./own-commits.ts";
import { OwnersNow, serveOwners } from "./owners.ts";
import { whoUnlinked, withoutPaths } from "./plain.ts";
import { branchesPlugin } from "./plugin.ts";
import { servePreview } from "./preview.ts";
import { PreviewsObject, servePreviews } from "./previews.ts";
import { recordOf } from "./record.ts";
import { wordsOf } from "./reports.ts";
import { LandingApproval, StoppedRequest } from "./request.ts";
import { Seen, serveSight } from "./sight.ts";
import { serveStore } from "./store.ts";
import { BACKGROUND_KEPT } from "./store-background.ts";
import { BranchesStore } from "./stored.ts";
import { serveTargetChanges } from "./target-changes.ts";
import { serveTold } from "./told.ts";

const DEFAULTS = {
	target: "main",
	checks: [],
	setup: [],
	isolate: true,
	worktrees: "",
	prefix: PREFIX,
	push: "",
	preview: "",
	after: "",
	files: [],
	tools: [],
	background: NO_BACKGROUND,
};
/** More than there are settings. */
const MANY = 20;
const NONE: RepositorySettings = { ...DEFAULTS, folder: "", target: "" };

export default defineFacet((host, self) => {
	// What a crash or a worktree removed by hand left of worktrees' scratch folders.
	void sweepScratch().catch((error) => console.warn("ultimate.branches: sweeping scratch folders:", error));
	serveStore(host);
	serveOwners(host);
	serveSight(host);
	serveChats(host);
	serveGithub(host);
	serveRequestTypes(self, [LandingApproval, StoppedRequest]);
	// A yes ends with the flag of who said it, for good.
	contribute(host, branchesPlugin.id("flags"), (self) => {
		const store = self.get(BranchesStore, {});
		self.on(
			self.get(OwnersNow, {}).owners,
			async ({ value }, ctx) => void (await store.owned({ owners: value }, ctx)),
		);
	});
	self.contribute(SessionRemoved, async (session, ctx) => {
		await (await ctx.get(BranchesStore, {})).close({ session }, ctx);
	});
	serveTold(host);
	servePreview(host);
	servePreviews(host);
	serveLanded(host);
	serveIcon(host);
	serveOwnCommits(host);
	serveLines(host);
	host.serve(RepositoryConfiguring, ({ repository }) => ({
		configure: ({ by, at, changes, from }, ctx) => configure(repository, at, by, changes, ctx, from),
	}));
	serveTargetChanges(host);
	thingServer(host, RepositoryKind, {
		implement: ({ thing: repository, workspace, caller, granted, self }) => {
			const store = self.get(BranchesStore, {});
			const runtime = self.registry(ServerRuntime);
			const modelSet = self.registry(MainModels);
			const edit = granted.has("edit");
			const settings = self.liveQuery(store.settings.one, { repository }, { first: 1 });
			const changed = self.liveQuery(store.changed.ofRepository, { repository }, { first: MANY });
			const runs = self.liveQuery(store.backgroundRuns.ofRepository, { repository }, { first: BACKGROUND_KEPT });
			const landed = self.liveQuery(store.landings.settled, { repository }, { first: LANDINGS_COUNTED });
			const seen = self.get(Seen, { repository, caller: callerKeyOf(caller), edit: edit ? "edit" : "" });
			return {
				settings: () => self.derive([settings], ([{ rows }]) => rows[0] ?? NONE),
				changed: () => self.derive([changed], ([{ rows }]) => rows),
				target: () => self.derive([settings], ([{ rows }]) => rows[0]?.target ?? ""),
				files: () => self.derive([settings], ([{ rows }]) => rows[0]?.files ?? []),
				tools: () => self.derive([settings], ([{ rows }]) => rows[0]?.tools ?? []),
				background: () =>
					self.derive(
						[settings, runs, landed],
						([
							{
								rows: [set],
							},
							{ rows: ran },
							{ rows: logged },
						]) => backgroundOf(set?.background ?? NO_BACKGROUND, ran, logged, edit),
					),
				github: () => self.get(OnGithub, { repository }).github,
				icon: () => self.get(LandedIcon, { workspace }).icon,
				branches: () => self.list("branches", seen.branches).value,
				queue: () => self.list("queue", seen.queue).value,
				log: () => self.list("log", seen.log).value,
				mine: () => {
					const session = caller.kind === "agent" ? caller.session : undefined;
					if (session === undefined) return constant(null);
					const row = self.liveQuery(store.branches.ofSession, { repository, session }, { first: 1 });
					return self.derive([row], ([{ rows }]) => {
						const [own] = rows;
						if (own === undefined) return null;
						return {
							...withoutPaths(own),
							startedBy: "" as SessionId,
							who: whoUnlinked(own),
							waitsFor: own.waitsFor && ("" as BranchId),
							// Its agent works there.
							worktree: own.worktree,
							machine: own.machine,
						};
					});
				},
				start: (args, ctx) =>
					runtime.value.host.root((root) => start(repository, caller, args, modelSet.value, root), ctx),
				submit: (args, ctx) =>
					runtime.value.host.root((root) => submit(repository, caller, args, runtime.value.host, root), ctx),
				configure: (changes, ctx) =>
					runtime.value.host.root((root) => configure(repository, workspace, caller, changes, root), ctx),
				conclude: (args, ctx) =>
					runtime.value.host.root((root) => conclude(repository, caller, args, edit, root), ctx),
				wait: (args, ctx) => runtime.value.host.root((root) => wait(repository, caller, args, root), ctx),
				tell: (args, ctx) => runtime.value.host.root((root) => tell(repository, caller, args, root), ctx),
				quotes: (_args, ctx) =>
					runtime.value.host.root(async (root) => {
						if (caller.kind !== "agent") throw refused("only a session's own agents ask this of it");
						const { session } = caller;
						const ultimate = await ultimateAt(session, runtime.value, root);
						return (
							ultimate !== undefined &&
							!(await isClosed({ session, project: ultimate }, runtime.value.host, root))
						);
					}, ctx),
				rests: ({ conversation }, ctx) =>
					runtime.value.host.root(async (root) => {
						if (caller.kind !== "agent") throw refused("only a session's own agents ask this of it");
						// A helper's run, or a thread's, ends into its main conversation.
						const main = (await agentsOf(caller.session, root))?.main.value;
						return main === conversation && store.resting({ session: caller.session }, root);
					}, ctx),
				preview: ({ conversation }, ctx) =>
					runtime.value.host.root(async (root) => {
						if (caller.kind !== "agent") throw refused("a branch's own agents start its preview");
						const [mine] = (await store.branches.ofSession.page({ repository, session: caller.session }, 1, root))
							.items;
						if (
							mine === undefined ||
							mine.cleanup.state !== "none" ||
							mine.state === "landed" ||
							mine.state === "closed"
						)
							throw refused("only a branch at work has a preview, from its own session");
						if (mine.machine !== "")
							throw refused(
								"a preview runs only for a branch on This device: start the app on your machine yourself",
							);
						if (mine.worktree === "")
							throw refused("this branch works in the project's own folder: start the app there yourself");
						const settings = await store.repository({ repository }, root);
						if (settings === null)
							throw refused(
								"this repository was removed: tell the people here; an owner sets one up again in the project's Repository settings",
							);
						if (settings.preview === "")
							throw refused(
								"this project has no preview command. Tell whoever started you how its app starts, so that it sets `preview` in the Repository settings",
							);
						await usesDevice(workspace, caller, root);
						const { session } = caller;
						const { worktree, branch } = mine;
						const previews = await root.get(PreviewsObject, {});
						const { root: folder, preview: command } = settings;
						return previews.open(
							{ branch, repository, session, conversation, worktree, root: folder, command },
							root,
						);
					}, ctx),
				checkNow: (_args, ctx) =>
					runtime.value.host.root(async (root) => {
						if (caller.kind === "agent") {
							const { session } = caller;
							if ((await ultimateAt(session, runtime.value, root)) !== session)
								throw refused(
									"only the project's @ultimate starts the background checks; people press Run now on the lander's page",
								);
							return store.checkNow({ repository, why: "@ultimate" }, root);
						}
						if (!edit) throw refused("only who may change the Repository settings starts the background checks");
						return store.checkNow({ repository, why: await callerName(caller, root) }, root);
					}, ctx),
				record: ({ submission }, ctx) =>
					runtime.value.host.root((root) => recordOf(repository, caller, submission, edit, root), ctx),
				discard: async ({ branch, work }, ctx) => {
					await usesDevice(workspace, caller, ctx);
					if ((await seenBranch(repository, caller, branch, edit, ctx)) === undefined)
						throw refused("there is no such branch: `list` names those you see");
					await usesDevice(workspace, caller, ctx, (await store.where({ branch }, ctx))?.machine);
					const discarded = await store.discard({ branch, work }, ctx);
					return answered(repository, caller, discarded, edit, ctx);
				},
			};
		},
		making: async ({ thing: repository, workspace, input, by }, ctx) => {
			await usesDevice(workspace, callerOf(by), ctx);
			if (!(await isProject(workspace, ctx)))
				throw refused("a repository is made in a project, where its branches' sessions go");
			const { folder: typed, ...given } = input;
			const { folder, common } = await usable(repositoryAt(typed));
			const settings = await usable(checked(folder, { ...given, target: given.target ?? DEFAULTS.target }));
			await (await ctx.get(BranchesStore, {})).add({ repository, ...DEFAULTS, folder, common, ...settings }, ctx);
		},
		// Its branches are cleaned up as finished ones; what holds work nobody landed stays on the disk.
		deleted: async (repository, ctx) => {
			const store = await ctx.get(BranchesStore, {});
			const settings = await store.repository({ repository }, ctx);
			if (settings === null) return;
			await store.retire({ repository }, ctx);
			const integration = integrationIn(settings.root);
			await withLander(settings, ctx, () => removeTried(settings.folder, integration));
			await removeBackground(settings.folder, settings.root);
			await store.remove({ repository }, ctx);
		},
	});
});

/** Changes `repository`'s settings for `caller`, who uses This device at `workspace`, in the server's `ctx`. */
async function configure(
	repository: RepositoryId,
	workspace: WorkspaceId,
	caller: Caller,
	changes: RepositoryChanges,
	ctx: Ctx<PiRoamPrincipal>,
	from?: ListsBefore,
): Promise<null> {
	await usesDevice(workspace, caller, ctx);
	const store = await ctx.get(BranchesStore, {});
	const settings = await store.repository({ repository }, ctx);
	if (settings === null)
		throw refused(
			"this repository was removed: tell the people here; an owner sets one up again in the project's Repository settings",
		);
	const given = await usable(checked(settings.folder, changes, settings.background));
	return store.configure({ repository, by: await callerName(caller, ctx), ...(from && { from }), ...given }, ctx);
}

async function callerName(caller: Caller, ctx: Ctx<PiRoamPrincipal>): Promise<string> {
	if (caller.kind === "agent") return nameOf(caller.session, ctx);
	if (caller.kind !== "person") return "";
	return (await (await ctx.get(People, {})).named({ person: caller.person }, ctx))?.name ?? "";
}

/** Refuses `caller` unless it may run commands on This device, or on `machine`, at `workspace`, by Pi Roam's own machine rule. */
async function usesDevice(
	workspace: WorkspaceId,
	caller: Caller,
	ctx: Ctx<PiRoamPrincipal>,
	machine = "",
): Promise<void> {
	const device = (machine as ThingId) || (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value;
	checkMachine(device, caller, await machineAnswer(await ctx.get(Things, {}), workspace, device, caller, ctx));
}

/** The settings given, as stored; throws what git or the disk says about one that can't work in `folder`. */
async function checked(
	folder: string,
	{ checks, worktrees, files, tools, background, ...given }: Omit<RepositoryInput, "folder">,
	before: Background = NO_BACKGROUND,
) {
	if (given.target !== undefined) await checkBranch(folder, given.target);
	if (given.prefix !== undefined) await checkPrefix(folder, given.prefix);
	if (given.push) await checkRemote(folder, given.push);
	return {
		...given,
		...(checks === undefined ? {} : { checks: checks.map(checkOf) }),
		...(background === undefined
			? {}
			: {
					background: {
						checks: background.checks?.map(checkOf) ?? before.checks,
						every: background.every ?? before.every,
						landings: background.landings ?? before.landings,
						quiet: background.quiet ?? before.quiet,
					},
				}),
		// Not looked for in `folder`: a coordinator's worktree may have them where the folder doesn't (setup makes them).
		...(files === undefined ? {} : { files: [...new Set(files.map(insidePath))] }),
		...(tools === undefined ? {} : { tools: [...new Set(tools)] }),
		...(worktrees === undefined ? {} : { worktrees: worktrees && (await folderAt(worktrees)) }),
	};
}

const checkOf = (check: CheckInput) =>
	typeof check === "string"
		? { command: check, minutes: CHECK_MINUTES }
		: { command: check.command, minutes: check.minutes ?? CHECK_MINUTES };

/** How many landings the count toward the next background run reads at most. */
const LANDINGS_COUNTED = 100;

/** What `background` did and does next; commands and output for `edit` alone. */
function backgroundOf(
	background: Background,
	runs: readonly BackgroundRun[],
	landed: readonly Logged[],
	edit: boolean,
): BackgroundState {
	const { checks, every, landings } = background;
	const [last] = runs;
	const since = last?.queuedAt ?? 0;
	const count = landed.filter(({ outcome, endedAt }) => outcome === "landed" && endedAt > since).length;
	const shown = edit
		? runs
		: runs.map((run) => ({
				...run,
				reason: "",
				outputs: [],
				steps: run.steps.map((step) => ({ ...step, command: "" })),
			}));
	return {
		set: checks.length > 0,
		runs: [...shown],
		next: (every > 0 && checks.length > 0
			? last === undefined
				? Date.now()
				: since + every * 3_600_000
			: 0) as BackgroundState["next"],
		landingsLeft: landings > 0 && checks.length > 0 ? Math.max(0, landings - count) : 0,
	};
}

/** Folder `path`, made if it isn't there, as git spells it. */
async function folderAt(path: string): Promise<string> {
	await mkdir(path, { recursive: true, mode: 0o700 });
	return realpath(path);
}

/** What git says about the owner's input, as a refusal in words. */
function usable<T>(answer: Promise<T>): Promise<T> {
	return answer.catch((error) => {
		throw refused(wordsOf(error));
	});
}
