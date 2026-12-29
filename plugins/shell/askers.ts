// Who asks in the Inbox and in which project, for the request rows Pi Roam gives this reader. Every list read
// here is this reader's own, and a request names its session only to somebody who may read that chat: what they may not see has no asker here.
import { PI_WORKSPACE, type RequestView, type SessionId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { useHeldEach, useLocate, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useMemo } from "react";
import { GlobalKind, StandingKind } from "../agent/contract.ts";
import { automationOf } from "../automations/contract.web.ts";
import { type Branch, RepositoryKind } from "../branches/contract.ts";
import { type ProjectLook, useProjectLooks } from "../branches/contract.web.ts";
import { type Specialist, SpecialistsKind } from "../specialists/contract.ts";
import { isLoading, useThingsOf } from "./projects.ts";

export type Who =
	| { readonly kind: "ultimate" }
	| { readonly kind: "branch"; readonly branch: Branch }
	| { readonly kind: "specialist"; readonly specialist: Specialist }
	/** A person's session, or an automation. */
	| { readonly kind: "named"; readonly name: string };

export type Asker = {
	/** None for the one above all projects. `look`: a project without @ultimate has no sign. */
	readonly project?: {
		readonly workspace: WorkspaceId;
		readonly name: string;
		readonly look?: ProjectLook | undefined;
	};
	readonly who: Who;
};

/** The sessions of our projects that aren't a person's, and the projects' signs. */
type Known = {
	readonly bySession: ReadonlyMap<SessionId, Asker>;
	readonly looks: ReadonlyMap<WorkspaceId, ProjectLook>;
};

const CHILDREN = ["info", "children"] as const;
const SESSION = ["session"] as const;
const BRANCHES = ["branches"] as const;
const SPECIALISTS = ["specialists"] as const;
const NONE = [] as const;

/** Read once for all rows; `undefined` while it loads. */
export function useKnown(): Known | undefined {
	const pi = useWorkspace(PI_WORKSPACE, CHILDREN);
	const { info, children } = pi.kind === "ready" ? pi.held.data : {};
	const rows = children?.rows ?? NONE;
	const projects = useMemo(
		() => rows.filter(({ kind, presence }) => kind === Project.name && presence.kind === "present"),
		[rows],
	);
	const looks = useProjectLooks(useMemo(() => projects.map(({ workspace }) => workspace), [projects]));
	const standings = useThingsOf(projects, StandingKind);
	const repositories = useThingsOf(projects, RepositoryKind);
	const specialists = useThingsOf(projects, SpecialistsKind);
	const root = info?.workspace;
	const global = useThingsOf(
		useMemo(() => (root === undefined ? [] : [{ workspace: root }]), [root]),
		GlobalKind,
	);
	const heldStandings = useHeldEach(StandingKind.contract, standings.things, SESSION);
	const heldRepositories = useHeldEach(RepositoryKind.contract, repositories.things, BRANCHES);
	const heldSpecialists = useHeldEach(SpecialistsKind.contract, specialists.things, SPECIALISTS);
	const heldGlobal = useHeldEach(GlobalKind.contract, global.things, SESSION);
	const loading =
		pi.kind === "loading" ||
		[standings, repositories, specialists, global].some((each) => each.loading) ||
		[heldStandings, heldRepositories, heldSpecialists, heldGlobal].some((each) => each.some(isLoading));
	// Every ready answer is read, also while another still loads: one only held is a read never used (Pi Roam warns).
	const known = useMemo(() => {
		const bySession = new Map<SessionId, Asker>();
		const add = (session: SessionId | null, workspace: WorkspaceId, who: Who) => {
			const project = projects.find((each) => each.workspace === workspace);
			if (session !== null && project !== undefined)
				bySession.set(session, { project: { workspace, name: project.name, look: looks.get(workspace) }, who });
		};
		for (const [at, hold] of heldRepositories.entries())
			if (hold.kind === "ready")
				for (const branch of hold.held.data.branches.rows)
					add(branch.session, repositories.things[at]!.workspace, { kind: "branch", branch });
		for (const [at, hold] of heldSpecialists.entries())
			if (hold.kind === "ready")
				for (const specialist of hold.held.data.specialists)
					for (const chat of specialist.chats)
						add(chat, specialists.things[at]!.workspace, { kind: "specialist", specialist });
		for (const [at, hold] of heldStandings.entries())
			if (hold.kind === "ready") add(hold.held.data.session, standings.things[at]!.workspace, { kind: "ultimate" });
		const [above] = heldGlobal;
		if (above?.kind === "ready" && above.held.data.session !== null)
			bySession.set(above.held.data.session, { who: { kind: "ultimate" } });
		return { bySession, looks };
	}, [
		projects,
		looks,
		standings.things,
		repositories.things,
		specialists.things,
		heldStandings,
		heldRepositories,
		heldSpecialists,
		heldGlobal,
	]);
	return loading ? undefined : known;
}

const askerOf = ({ conversation, workspace }: RequestView): WorkspaceId => conversation?.session ?? workspace;

/** Whether it is about another place than its asker's, as when an agent asks for a role there: Pi Roam's words name that. */
export const isElsewhere = (request: RequestView, { project }: Asker) =>
	request.workspace !== askerOf(request) && request.workspace !== project?.workspace;

const AGENT_SUFFIX = "'s agent";

/** Who asks `request`, `"loading"` while that isn't known; `undefined`: Pi Roam's own line says it, as for a person, a plugin or a session outside projects. */
export function useAsker(request: RequestView, known: Known | undefined): Asker | "loading" | undefined {
	// Of an archived session, as every finished branch's, a request only says where it was asked: there. Its project's list still has it.
	const session = askerOf(request);
	const found = known?.bySession.get(session as SessionId);
	const isOther = request.conversation !== undefined && known !== undefined && found === undefined;
	const located = useLocate(isOther ? { kind: "workspace", workspace: session } : undefined);
	const automation = automationOf(request);
	return useMemo(() => {
		const named = (name: string): Who => ({ kind: "named", name });
		if (known === undefined || (isOther && located.kind === "loading")) return "loading";
		if (found !== undefined) return automation === undefined ? found : { ...found, who: named(automation) };
		if (!isOther || located.kind !== "ready") return undefined;
		const project = located.path.findLast(({ kind, present }) => kind === Project.name && present);
		if (project === undefined) return undefined;
		const { workspace, name } = project;
		// "'s agent" is how Pi Roam names a session's agent to everybody.
		const { asker } = request;
		const own = asker.endsWith(AGENT_SUFFIX) ? asker.slice(0, -AGENT_SUFFIX.length) : asker;
		return { project: { workspace, name, look: known.looks.get(workspace) }, who: named(automation ?? own) };
	}, [found, isOther, located, automation, request, known]);
}
