// A project's own agents on the server: read from what landed, and what any helper is told, shipped or the project's.
import {
	type Ctx,
	type FacetHost,
	invalid,
	type PiRoamPrincipal,
	reportError,
	sleep,
	WorkspaceId,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ServerRuntime, WorkspaceKindOf } from "@earendil-works/pi-roam/v1/server";
import { LandedFiles } from "../branches/contract.server.ts";
import { unlessEnded } from "../shared/errors.ts";
import { FILES } from "../shared/project-files.ts";
import { AGENTS_FOLDER, agentsIn, isShipped, type OwnFile } from "./agent-files.ts";
import { OwnAgents } from "./agents.ts";
import { familyOf } from "./families.ts";
import { crewPlugin } from "./plugin.ts";
import { ownText, ROLE_NAMES, ROLES, roleText } from "./roles.ts";

type Root = Ctx<PiRoamPrincipal>;

/** How long after a landing the page may show what was there before, in ms. */
const EVERY = 3_000;

/** How long `ultimate.branches` may take to be there: nothing here waits for one that is off. */
const READY = { readyTimeout: 2_000 };

/** The own agents of the project `workspace`, live. */
export const OwnAgentsAt = crewPlugin.local("own-agents", {
	version: 1,
	params: { workspace: WorkspaceId },
	members: { own: OwnAgents },
});

export function serveOwnAgents(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(OwnAgentsAt, ({ workspace }, self) => {
		const runtime = self.registry(ServerRuntime);
		let known: string | undefined;
		/** What is there now; `undefined`: the same as before. */
		const look = async (root: Root): Promise<OwnAgents | undefined> => {
			// Through a session, its guest would read what is the project's.
			if ((await root.get(WorkspaceKindOf, { workspace })).kind.value !== Project.name)
				return { state: "elsewhere", agents: [], more: 0 };
			const landed = await landedAt(workspace, root, known);
			known = landed?.commit;
			if (landed === null) return { state: "none", agents: [], more: 0 };
			if (landed.files === null) return undefined;
			const agents = agentsIn(landed.files).map(({ text: _, ...shown }) => shown);
			return { state: "read", agents, more: landed.more };
		};
		return {
			own: self.follow<OwnAgents>(async (observer, context) => {
				const { context: own, cancel } = withCancel(context);
				let failing = false;
				const next = async (): Promise<OwnAgents | undefined> => {
					try {
						const now = await runtime.value.host.root(look, own);
						failing = false;
						return now;
					} catch (error) {
						if (own.abortSignal?.aborted || failing) return undefined;
						failing = true;
						known = undefined;
						reportError("crew: reading a project's own agents", error, own);
						return { state: "failed", agents: [], more: 0 };
					}
				};
				let shown = (await next()) ?? { state: "failed" as const, agents: [], more: 0 };
				void (async () => {
					while (!own.abortSignal?.aborted) {
						await sleep(EVERY, own).catch(unlessEnded(own));
						const now = await next();
						if (now === undefined || JSON.stringify(now) === JSON.stringify(shown)) continue;
						shown = now;
						observer.advance({ kind: "value", value: now, ops: [["r", now]], retired: false }, own);
					}
				})();
				return { value: shown, detach: cancel };
			}),
		};
	});
}

const landedAt = async (workspace: WorkspaceId, root: Root, known?: string) =>
	(await root.get(LandedFiles, { workspace }, READY)).read(
		{ folder: AGENTS_FOLDER, suffix: ".md", ...FILES, ...(known === undefined ? {} : { known }) },
		root,
	);

/** The own agents in effect at `workspace`, those with a fault too; `undefined` when they can't be read now. */
export async function ownAt(workspace: WorkspaceId, root: Root): Promise<OwnFile[] | undefined> {
	try {
		const landed = await landedAt(workspace, root);
		return landed === null ? [] : agentsIn(landed.files ?? []);
	} catch (error) {
		root.abortSignal?.throwIfAborted();
		reportError("crew: reading a project's own agents", error, root);
		return undefined;
	}
}

/**
 * What the helper `name` is told before its task, the tools it gets and its model family: the one source for whoever
 * starts one and for the page. A shipped one is there whatever the project's files say.
 */
export async function helperAt(name: string, workspace: WorkspaceId, root: Root) {
	const own = await ownAt(workspace, root);
	const found = own?.find((agent) => agent.name === name);
	const said = found && { file: `${AGENTS_FOLDER}/${name}.md`, text: found.text };
	if (isShipped(name))
		return {
			text: roleText(name, found?.fault === null ? said : undefined),
			tools: [...ROLES[name].tools],
			family: familyOf(name) ?? null,
		};
	if (found?.fault === null) return { text: ownText(name, said!), tools: found.tools, family: found.family };
	const names = [...ROLE_NAMES, ...(own ?? []).flatMap((each) => (each.adds || each.fault ? [] : [each.name]))];
	const why =
		own === undefined
			? "The project's own agents can't be read just now."
			: found?.fault
				? `${AGENTS_FOLDER}/${name}.md, as it landed, can't be used: ${found.fault.en}`
				: "There is no such role.";
	throw invalid("args", `crew: ${why} The roles are ${names.join(", ")}`);
}
