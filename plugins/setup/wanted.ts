// A project an owner told Ultimate to set up, and who may read and change a project's settings and its coordinators' models.
// Whether an owner asked, and who, the server reads from what Pi Roam recorded of the run that asks; the agent says only what is
// wanted. What an owner asked for is done in their name, as on their page.
import { basename } from "node:path";
import {
	BACKGROUND_CONTEXT,
	type FacetHost,
	forbidden,
	invalid,
	isChordError,
	type PersonId,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type SessionId,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { GlobalNow, ultimateIn } from "../agent/contract.server.ts";
import {
	CONFIGURE,
	COORDINATOR,
	OWN_REPOSITORY_SETTINGS,
	type ProjectReady,
	ProjectSetup,
	REPOSITORY_SETTINGS,
	type RepositoryNow,
	type RepositoryWanted,
	SET_UP_PROJECT,
	StandingKind,
} from "../agent/contract.ts";
import { othersHere } from "../branches/contract.server.ts";
import { isCoordinator, RepositoryKind } from "../branches/contract.ts";
import { type Asking, chosenAt, ownerAsking, ownersBehind } from "../crew/contract.server.ts";
import { ownWorker } from "../shared/admit.ts";
import { thingIn } from "../shared/things.ts";
import { coordinatorOf, isSameModel, type MayModel } from "./coordinator.ts";
import { type Prepared, plain, prepare } from "./folder.ts";
import { foundIn } from "./found.ts";
import { folderOf, setUpProject } from "./project.ts";
import { projectSettings } from "./project-settings.ts";
import { isChange, repositoryBy, repositoryFor, repositoryIn } from "./repository.ts";
import { as, type Host, type Root } from "./roots.ts";
import { type Alone, inTurn, projectsIn } from "./steps.ts";
import { SetupStore } from "./store.ts";

/** How long a new @ultimate may take to have its session, in ms. */
const SESSION = 15_000;

const refused = (why: string) => forbidden(`setup: ${why}`);
const UNSEEN = "this call was not found in its conversation, so nobody can say whose wish it is; try it again";
const ASKING: Asking = {
	tool: SET_UP_PROJECT,
	working: true,
	unseen: UNSEEN,
	refused,
};
/** Stricter, for a change: its commands run on this machine, so nothing else may stand beside the owner's words, no report either. */
const SETTING: Asking = {
	...ASKING,
	alone: true,
	tool: REPOSITORY_SETTINGS,
	refused: (why) =>
		refused(
			`a project's Repository settings are changed only for an owner's own message or answer here, with no other message or report beside it: ${why}. Nothing was changed. Tell the owner, who can ask for it in a message of their own or open the Repository's Settings`,
		),
};

/** A project's own @ultimate, where somebody who is no owner could have it act: then only an owner's word changes them. */
const own = (tool: string): Asking => ({
	...ASKING,
	tool,
	refused: (why) =>
		refused(
			`somebody who is no owner has a role in this Pi, so this is changed only for an owner's own message or answer here: ${why}. Nothing was changed. Ask an owner with your question tool, and name the change word for word`,
		),
});

type Wanted = { readonly folder: string; readonly repository?: string; readonly name?: string };

/** `alone`: beside no other setup. */
export function serveProjectSetup(host: FacetHost<PiRoamPrincipal>, alone: Alone): void {
	/** One after the other, so that two calls for one folder make one project, and a change tells what it replaced. */
	const next = inTurn();
	/** Apart, so that a session that answers late holds up no project's settings. */
	const nextCoordinator = inTurn();
	host.serve(
		ProjectSetup,
		({ session }, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			return {
				setUp: ({ conversation, task, ...wanted }, ctx) =>
					runtime.value.host.root(async (root) => {
						await onlyUltimate(session, root);
						const owner = await ownerOf({ session, conversation }, task, root);
						return next(async () => {
							root.abortSignal?.throwIfAborted();
							return have(wanted, owner, runtime.value.host, alone, root);
						});
					}, ctx),
				repository: ({ conversation, task, wanted }, ctx) =>
					runtime.value.host.root(async (root) => {
						const global = await globalOf(session, root);
						if (global === undefined)
							return ofOwnProject({ session, conversation }, task, wanted, runtime.value.host, next, root);
						// Reading needs no owner's word: crew's guard lets it run only where no stranger had a hand. It reads with the rights of
						// the owner who made Ultimate.
						const { project: _named, ...changes } = wanted;
						const owner = isChange(changes)
							? await ownerAsking({ session, conversation }, task, SETTING, root)
							: global.maker;
						return next(() =>
							as(owner, runtime.value.host, root, (as) => repositoryFor(owner, wanted, as, root)),
						);
					}, ctx),
				coordinator: ({ conversation, task, wanted }, ctx) =>
					runtime.value.host.root(async (root) => {
						const project = await ofUltimate(session, root);
						const may = mayModel({ session, conversation }, task, COORDINATOR, project, root);
						return nextCoordinator(() => coordinatorOf({ session, project }, wanted, may, root));
					}, ctx),
				configure: ({ conversation, task, wanted }, ctx) =>
					runtime.value.host.root(async (root) => {
						const project = await ofUltimate(session, root);
						const mine = { session, conversation };
						const model = mayModel(mine, task, CONFIGURE, project, root);
						const change = async () => {
							if (await othersHere(root)) await ownerAsking(mine, task, own(CONFIGURE), root);
						};
						const name = await nameOf(project, root);
						return next(() => projectSettings({ session, project }, name, wanted, { change, model }, root));
					}, ctx),
			};
		},
		{ admit: ownWorker },
	);
}

/** The global @ultimate, if `session` is it. */
async function globalOf(session: SessionId, root: Root) {
	const now = await (await root.get(GlobalNow, {})).read({}, root);
	return now?.session === session ? now : undefined;
}

async function onlyUltimate(session: SessionId, root: Root): Promise<void> {
	if ((await globalOf(session, root)) === undefined)
		throw refused("only Ultimate, the session above all projects, sets up projects");
}

/** The project whose own @ultimate `session` is. */
async function ofUltimate(session: SessionId, root: Root): Promise<WorkspaceId> {
	const project = (await root.get(Workspace, { workspace: session })).info.value.parent;
	if (!project || (await ultimateIn(project, root)) !== session)
		throw refused("only a project's own @ultimate reads and changes this");
	return project;
}

/**
 * Refuses `model` unless an owner's own words stand behind the run of call `task`, or, while nobody but owners has a role here,
 * people chose it for agents already: another company than they chose never reads what they do by an agent's wish alone.
 */
function mayModel(
	mine: { readonly session: SessionId; readonly conversation: ConversationKey },
	task: number,
	tool: string,
	project: WorkspaceId,
	root: Root,
): MayModel {
	return async (model, alone) => {
		try {
			await ownerAsking(mine, task, own(tool), root);
			return;
		} catch (error) {
			if (!isChordError(error, "forbidden") || (await othersHere(root))) throw error;
		}
		const chosen = (await chosenAt(project, root)).some((each) => isSameModel(each, model));
		const why =
			alone ?? (chosen ? "" : "only a model that people here chose under Model families is set, and this is none");
		if (why !== "")
			throw refused(
				`without an owner's own message or answer here, ${why}. Nothing was changed. Ask an owner with your question tool, and name the model and its provider, which then reads what is said and read there`,
			);
	};
}

/** The settings of the project `mine` is in: its @ultimate reads and changes them, a coordinator reads them. */
async function ofOwnProject(
	mine: { readonly session: SessionId; readonly conversation: ConversationKey },
	task: number,
	{ project: named, ...wanted }: RepositoryWanted,
	host: Host,
	next: Alone,
	root: Root,
): Promise<RepositoryNow> {
	const { session } = mine;
	if (named !== undefined) throw refused("only Ultimate, the session above all projects, names a project");
	const project = (await root.get(Workspace, { workspace: session })).info.value.parent;
	const isUltimate = project !== null && (await ultimateIn(project, root)) === session;
	if (!project || !(isUltimate || (await isCoordinatorIn(project, session, host, root))))
		throw refused("only a project's @ultimate and its coordinators read its Repository settings");
	if (isChange(wanted) && !isUltimate)
		throw refused("a coordinator only reads these settings. Tell whoever started you what should change, and why");
	const place = { project, name: await nameOf(project, root) };
	return next(async () => {
		// Only once it is its turn: a role may be given while it waits.
		if (isChange(wanted) && (await othersHere(root)))
			await ownerAsking(mine, task, own(OWN_REPOSITORY_SETTINGS), root);
		return repositoryBy(session, place, wanted, root);
	});
}

/** Whether `session` works on a branch of `project`'s repository. */
async function isCoordinatorIn(project: WorkspaceId, session: SessionId, host: Host, root: Root): Promise<boolean> {
	const thing = await repositoryIn(project, root);
	if (thing === undefined) return false;
	const itself = { principal: { kind: "worker", session } } as const;
	return host.root(
		async (as) => {
			const held = withTicks(await as.get(RepositoryKind.contract, { workspace: session, thing }), "work");
			return isCoordinator(held?.mine.value ?? null);
		},
		root,
		itself,
	);
}

/** The one owner who typed what the run of call `task` answers. */
async function ownerOf(
	mine: { readonly session: SessionId; readonly conversation: ConversationKey },
	task: number,
	root: Root,
): Promise<PersonId> {
	const owners = await ownersBehind(mine, task, ASKING, root);
	if (typeof owners === "string") throw refused(owners);
	const [owner, another] = owners.typed;
	if (owner === undefined)
		throw refused(
			"only an owner's own message here sets up a project, and this run answers none. Tell them what you would set up",
		);
	if (another !== undefined)
		throw refused(
			"more than one owner wrote since your last answer, so nobody can say in whose name it would be. Ask the one who wants it to say so once more",
		);
	return owner;
}

/** Has a project of `owner`'s as `wanted`: a new one, or the one in that folder finished. */
async function have(wanted: Wanted, owner: PersonId, host: Host, alone: Alone, root: Root): Promise<ProjectReady> {
	const { folder, did, why } = await prepared(wanted, host, root);
	const done = [...did];
	const missing: string[] = [];
	const there: WorkspaceId[] = [];
	for (const project of await projectsIn(root)) if ((await folderOf(project, root)) === folder) there.push(project);
	if (there.length > 1) {
		const names = await Promise.all(there.map((project) => nameOf(project, root)));
		throw invalid(
			"args",
			`setup: ${[...done, `${folder} has several projects already, ${names.join(", ")}`].join(" ")}: none was changed`,
		);
	}
	const project =
		there[0] ??
		(await make(folder, wanted.name, owner, host, root).catch((error) => {
			root.abortSignal?.throwIfAborted();
			if (!isChordError(error)) throw error;
			throw invalid("args", `setup: ${[...done, `No project was made: ${error.message}`].join(" ")}`);
		}));
	const name = await nameOf(project, root);
	done.push(
		there.length === 0
			? `Made the project ${name}.`
			: `The project ${name} was there already for this folder; no second one was made.`,
	);
	const has = async (kind: Parameters<typeof thingIn>[1]) => (await thingIn(project, kind, root)) !== undefined;
	const before = { repository: await has(RepositoryKind.name), ultimate: await has(StandingKind.name) };
	const refusals: string[] = [];
	let repository: string | undefined = "";
	if (!before.ultimate || (!before.repository && why === "")) {
		const store = await root.get(SetupStore, {});
		// From here on a crash leaves it to the setup, which goes on by itself.
		await store.told({ project, maker: owner, folder }, root);
		await alone(async () => {
			const pi = await (await root.get(Things, {})).pi({}, root);
			const due = { project, pi, maker: owner, folder };
			repository = await setUpProject(due, host, root, (why) => refusals.push(why));
			if (repository !== undefined) await store.setUp({ project, repository }, root);
		});
	}
	const refusal = refusals.length === 0 ? "" : `: ${plain(refusals.join("; "))}`;
	if (before.repository) done.push("It had a repository already.");
	else if (await has(RepositoryKind.name)) done.push("Its repository is set up, without checks and without pushing.");
	else if (repository === undefined)
		missing.push("Its repository: it comes by itself once the plugin ultimate.branches runs.");
	else missing.push(`Its repository: ${why || `it was refused${refusal}`}.`);
	if (before.ultimate) done.push("It had its @ultimate already.");
	else if (await has(StandingKind.name)) done.push("Its @ultimate is there.");
	else missing.push(`Its @ultimate: it was refused${refusal}.`);
	const now = await nameOf(project, root);
	if (now !== name) done.push(`Named it ${now}, after its folder.`);
	const found = await foundIn(folder);
	return { project, name: now, folder, ultimate: await sessionIn(project, root), done, missing, found };
}

async function prepared({ folder, repository }: Wanted, host: Host, root: Root): Promise<Prepared> {
	try {
		const store = await root.get(SetupStore, {});
		const making = {
			begin: (step: string) => store.mark({ steps: [step] }, root),
			// Also after a stop, which ends `root`.
			end: (step: string) =>
				host.root(async (own) => (await own.get(SetupStore, {})).forget({ step }, own), BACKGROUND_CONTEXT),
		};
		return await prepare(folder, repository, making, root.abortSignal ?? new AbortController().signal);
	} catch (error) {
		root.abortSignal?.throwIfAborted();
		if (isChordError(error)) throw error;
		throw invalid("args", `setup: ${plain(error instanceof Error ? error.message : String(error))}`);
	}
}

/** Makes the project as Home does, in the owner's name. */
const make = (folder: string, name: string | undefined, owner: PersonId, host: Host, root: Root) =>
	as(owner, host, root, async (as) => {
		const pi = withTicks(await as.get(Workspace, { workspace: PI_WORKSPACE }), "make");
		if (pi === undefined) throw refused("this owner makes no projects in this Pi");
		const args = { kind: Project.name, name: name ?? basename(folder), input: { folder } as never };
		return (await pi.makeWorkspace(args, as)).workspace;
	});

const nameOf = async (project: WorkspaceId, root: Root) =>
	(await until((await root.get(Workspace, { workspace: project })).info, () => true, root)).name;

/** The session of the project's @ultimate, which is made right after it. */
async function sessionIn(project: WorkspaceId, root: Root): Promise<SessionId | null> {
	for (const end = Date.now() + SESSION; ; await new Promise((resolve) => setTimeout(resolve, 100))) {
		const session = await ultimateIn(project, root);
		if (session !== null || Date.now() > end) return session || null;
	}
}
