// A project an owner told Ultimate to set up. Whether one did, and who, the server reads from what Pi Roam recorded of the
// run that asks; the agent says only which folder, repository and name. All is done in that owner's name, as on their page.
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
import { type ProjectReady, ProjectSetup, SET_UP_PROJECT, StandingKind } from "../agent/contract.ts";
import { RepositoryKind } from "../branches/contract.ts";
import { type Asking, ownersBehind } from "../crew/contract.server.ts";
import { ownWorker } from "../shared/admit.ts";
import { type Prepared, plain, prepare } from "./folder.ts";
import { folderOf, setUpProject } from "./project.ts";
import { type Alone, as, type Host, inTurn, projectsIn, type Root, thingIn } from "./steps.ts";
import { SetupStore } from "./store.ts";

/** How long a new @ultimate may take to have its session, in ms. */
const SESSION = 15_000;

const refused = (why: string) => forbidden(`setup: ${why}`);
const ASKING: Asking = {
	tool: SET_UP_PROJECT,
	working: true,
	unseen: "this call was not found in its conversation, so nobody can say whose wish it is; try it again",
	refused,
};

type Wanted = { readonly folder: string; readonly repository?: string; readonly name?: string };

/** `alone`: beside no other setup. */
export function serveProjectSetup(host: FacetHost<PiRoamPrincipal>, alone: Alone): void {
	/** One after the other, so that two calls for one folder make one project. */
	const next = inTurn();
	host.serve(
		ProjectSetup,
		({ session }, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			return {
				setUp: ({ conversation, task, ...wanted }, ctx) =>
					runtime.value.host.root(async (root) => {
						const owner = await ownerOf({ session, conversation }, task, root);
						return next(async () => {
							root.abortSignal?.throwIfAborted();
							return have(wanted, owner, runtime.value.host, alone, root);
						});
					}, ctx),
			};
		},
		{ admit: ownWorker },
	);
}

/** The one owner who typed what the run of call `task` answers, in Ultimate's own session. */
async function ownerOf(
	mine: { readonly session: SessionId; readonly conversation: ConversationKey },
	task: number,
	root: Root,
): Promise<PersonId> {
	if ((await (await root.get(GlobalNow, {})).read({}, root))?.session !== mine.session)
		throw refused("only Ultimate, the session above all projects, sets up projects");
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
	return { project, name: now, folder, ultimate: await sessionIn(project, root), done, missing };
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
