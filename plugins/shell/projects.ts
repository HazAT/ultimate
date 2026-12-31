// What the sidebar shows of our projects, read from Pi Roam's rail model, `ultimate.agent`, `ultimate.branches` and the
// person's Inbox. A row comes only from a list Pi Roam gave this reader, a finished branch without one only where the server
// says that they may open its session, and helpers from the agent of a session they have a row of.
import {
	compareNames,
	idOf,
	Locate,
	NOT_ASKED,
	nul,
	PI_WORKSPACE,
	SessionId,
	sessionOf,
	type ThingId,
	type ThingListRow,
	ThingsList,
	union,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { AgentKind, SessionWorkspace, type SubagentRow } from "@earendil-works/pi-roam/v1/sessions";
import { namedContext, useHeldEach, useLocate, usePageSlot, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import type { RailModel, RailRow } from "@earendil-works/pi-roam/v1/web/coding";
import { useContext, useMemo } from "react";
import { AboveAll, GlobalKind, StandingKind } from "../agent/contract.ts";
import { ScheduleKind } from "../automations/contract.ts";
import {
	type BackgroundRun,
	type Branch,
	type GithubRepository,
	type QueueItem,
	RepositoryKind,
} from "../branches/contract.ts";
import { type ProjectLook, useProjectLooks } from "../branches/contract.web.ts";
import { GoalsKind, type Waits } from "../goals/contract.ts";
import { type Specialist, SpecialistsKind } from "../specialists/contract.ts";
import type { Activity } from "./on-top.ts";
import { shellPlugin } from "./plugin.ts";

export type WorkspaceRow = Extract<RailRow, { readonly kind: "workspace" }>;

export type ThingRow = Extract<RailRow, { readonly kind: "thing" }>;

/** A project with @ultimate. */
export type Ours = {
	readonly row: WorkspaceRow;
	/** Of its sign. */
	readonly look: ProjectLook;
	readonly ultimate: SessionId | null;
	/** The project memory: the thing @ultimate's session belongs to. */
	readonly memory: ThingId;
	/** Its repository on GitHub, if it has one there. */
	readonly github: GithubRepository | null;
	/** Newest first; empty without a repository. */
	readonly branches: readonly OurBranch[];
	/** Its repository, whose page is the lander's: the row of that. */
	readonly lander: ThingRow | undefined;
	/** How the last run of its background checks stands; `null`: none. */
	readonly background: BackgroundRun["state"] | null;
	/** Whom its open goal waits for; nobody without `ultimate.goals`. */
	readonly goal: Waits;
	/** Its specialists and the thing they are; none where it has no file of one. */
	readonly specialists: readonly Specialist[];
	readonly specialistsThing: ThingId | undefined;
};
/** A branch with what the lander's queue says of it. */
export type OurBranch = Branch & {
	/** What the lander's queue has of it, and its place there. */
	readonly item?: QueueItem | undefined;
	readonly place: number;
	/** Whether its landing waits for an owner. */
	readonly waits: boolean;
	/** The title of the branch it waits for; none for a reader who may not see that one. */
	readonly other?: string | undefined;
};

const LIST = ["list"] as const;
const SESSION = ["session"] as const;
const BRANCHES = ["github", "branches", "queue", "background"] as const;
const WAITS = ["waits"] as const;
const ROWS = ["children"] as const;
const SPECIALISTS = ["specialists"] as const;
const SUBAGENTS = ["subagents"] as const;
const LOCATION = ["location"] as const;

type OurProjects = {
	/** By name: the sidebar has an order of its own (on-top.ts). */
	readonly ours: readonly Ours[];
	/** Of the sessions this reader sees in each; `undefined` until all is known. */
	readonly activity: ReadonlyMap<WorkspaceId, Activity> | undefined;
};

/** Our projects right below the rail's root. */
export function useOurs(model: RailModel): OurProjects {
	const root = model.source.useLevel(model.root, model.rootPath);
	const projects = useMemo(
		() => (root.kind === "ready" ? model.level(root.value).places.filter(isProject) : []),
		[model, root],
	);
	const { things: standings, loading } = useThingsOf(projects, StandingKind);
	// Only those with @ultimate: the others are not ours to draw, and a hold would follow each of their branches.
	const withUltimate = useMemo(
		() => projects.filter((row) => standings.some(({ workspace }) => workspace === row.workspace)),
		[projects, standings],
	);
	const { things: repositories, rows: repositoryRows } = useThingsOf(withUltimate, RepositoryKind);
	const sessions = useHeldEach(StandingKind.contract, standings, SESSION);
	const branches = useHeldEach(RepositoryKind.contract, repositories, BRANCHES);
	const { things: goals } = useThingsOf(withUltimate, GoalsKind);
	const waits = useHeldEach(GoalsKind.contract, goals, WAITS);
	const { things: specialists } = useThingsOf(withUltimate, SpecialistsKind);
	const heldSpecialists = useHeldEach(SpecialistsKind.contract, specialists, SPECIALISTS);
	const looks = useProjectLooks(useMemo(() => withUltimate.map(({ workspace }) => workspace), [withUltimate]));
	// Its block reads the same rows: this asks the server for nothing more.
	const levels = useHeldEach(
		Workspace,
		withUltimate.map(({ workspace }) => ({ workspace })),
		ROWS,
	);
	const known = root.kind === "ready" && !loading && !levels.some(isLoading);
	const activity = useMemo(
		() =>
			known
				? new Map<WorkspaceId, Activity>(
						withUltimate.map(({ workspace }, at) => {
							const level = levels[at];
							const rows = level?.kind === "ready" ? level.held.data.children.rows : [];
							const sessions = rows.filter(({ kind }) => kind === SessionWorkspace.name);
							const times = sessions.map(({ presence }) =>
								presence.kind === "present" ? presence.touchedAt : 0,
							);
							return [
								workspace,
								{ at: Math.max(0, ...times), sessions: sessions.map((session) => session.workspace) },
							];
						}),
					)
				: undefined,
		[known, withUltimate, levels],
	);
	const ours = useMemo(
		() =>
			projects.flatMap((row): Ours[] => {
				const at = standings.findIndex(({ workspace }) => workspace === row.workspace);
				const standing = sessions[at];
				const look = looks.get(row.workspace);
				if (standing?.kind !== "ready" || look === undefined) return [];
				const repositoryAt = repositories.findIndex(({ workspace }) => workspace === row.workspace);
				const found = repositoryRows.find(({ thing }) => thing === repositories[repositoryAt]?.thing);
				const repository = branches[repositoryAt];
				const data = repository?.kind === "ready" ? repository.held.data : undefined;
				const queue = data?.queue.rows;
				const specialistsAt = specialists.findIndex(({ workspace }) => workspace === row.workspace);
				const theirs = heldSpecialists[specialistsAt];
				const goal = waits[goals.findIndex(({ workspace }) => workspace === row.workspace)];
				return [
					{
						row,
						look,
						ultimate: standing.held.data.session,
						memory: standings[at]!.thing,
						lander: found && landerRow(row, found),
						background: data?.background.runs[0]?.state ?? null,
						github: data?.github ?? null,
						branches: (data?.branches.rows ?? []).map((branch, _at, all) => {
							const place = queue?.findIndex((each) => each.branch === branch.branch) ?? -1;
							const item = queue?.[place];
							const other = all.find((each) => each.branch === branch.waitsFor)?.title;
							return { ...branch, item, place, waits: item?.state === "waiting", other };
						}),
						goal: goal?.kind === "ready" ? goal.held.data.waits : "nobody",
						specialists: theirs?.kind === "ready" ? theirs.held.data.specialists : [],
						specialistsThing: specialists[specialistsAt]?.thing,
					},
				];
			}),
		[
			projects,
			standings,
			looks,
			repositories,
			repositoryRows,
			sessions,
			branches,
			goals,
			waits,
			specialists,
			heldSpecialists,
		],
	);
	return { ours, activity };
}

/** The row of a project's repository, as Pi Roam's own rail makes one of a thing. */
const landerRow = ({ workspace, path }: WorkspaceRow, row: ThingListRow): ThingRow => ({
	kind: "thing",
	workspace,
	thing: row.thing,
	thingKind: row.kind,
	name: row.name,
	from: row.from,
	letIn: row.letIn,
	shares: row.shares,
	places: row.places,
	fixed: row.fixed,
	kept: row.kept !== null,
	hidden: row.hidden,
	path,
});

/**
 * The global Ultimate: for owners its session's row among those right at Global, its memory and automations; for one its
 * session was shared with, the row alone.
 */
export type Global = {
	readonly row: WorkspaceRow;
	/** Global itself, where the memory lives. */
	readonly pi: WorkspaceId;
	/** None for one who isn't an owner. */
	readonly memory: ThingId | undefined;
	/** The automations at Global, its own among them, which its row's menu opens instead of a row of their own. */
	readonly automations: ThingId | undefined;
};

export function useGlobal(model: RailModel): Global | undefined {
	const root = model.source.useLevel(model.root, model.rootPath);
	const level = root.kind === "ready" ? model.level(root.value) : undefined;
	const pi = level?.workspace;
	const here = useMemo(() => (pi === undefined ? [] : [{ workspace: pi }]), [pi]);
	const { things, loading } = useThingsOf(here, GlobalKind);
	const [held] = useHeldEach(GlobalKind.contract, things, SESSION);
	const owned = held?.kind === "ready" ? held.held.data.session : null;
	// Looked for only once it is known that Global doesn't tell, as it tells owners.
	const told = !loading && (held === undefined || !isLoading(held));
	const shared = useShared(told && owned === null ? level?.sessions : undefined);
	const row = level?.sessions.find((each) => each.workspace === (owned ?? shared));
	const memory = owned === null ? undefined : things[0]?.thing;
	const scheduled = useThingsOf(here, ScheduleKind).things[0]?.thing;
	const automations = owned === null ? undefined : scheduled;
	const isThere = row?.kind === "workspace" && pi !== undefined;
	return useMemo(
		() => (isThere ? { row, pi, memory, automations } : undefined),
		[isThere, row, pi, memory, automations],
	);
}

/** Which of `sessions`, right at Global, is the global Ultimate's, as the server tells whoever may read it. */
function useShared(sessions: readonly RailRow[] | undefined): WorkspaceId | null {
	const asked = useMemo(
		() =>
			(sessions ?? []).flatMap((each) =>
				each.kind === "workspace" ? [{ session: sessionOf(each.workspace) }] : [],
			),
		[sessions],
	);
	const above = useHeldEach(AboveAll, asked, ABOVE);
	const at = above.findIndex((each) => each.kind === "ready" && each.held.data.above);
	return asked[at]?.session ?? null;
}
const ABOVE = ["above"] as const;

const isProject = (row: RailRow): row is WorkspaceRow =>
	row.kind === "workspace" && row.workspaceKind === Project.name && row.presence.kind === "present";

/** The one thing of `Kind` living in each of `places`, as the kind's contract takes it; `loading` while some may come. */
export function useThingsOf<
	K extends
		| typeof StandingKind
		| typeof GlobalKind
		| typeof RepositoryKind
		| typeof GoalsKind
		| typeof SpecialistsKind
		| typeof ScheduleKind
		| typeof AgentKind,
>(places: readonly Pick<WorkspaceRow, "workspace">[], Kind: K) {
	const params = places.map(({ workspace }) => ({ workspace, kind: Kind.name, from: "here" as const }));
	const lists = useHeldEach(ThingsList, params, LIST);
	return useMemo(
		() => ({
			things: lists.flatMap((list, at) => {
				const row = list.kind === "ready" ? list.held.data.list.rows[0] : undefined;
				const thing = row === undefined ? undefined : idOf(Kind, row);
				return thing === undefined ? [] : [{ workspace: places[at]!.workspace as WorkspaceId, thing }];
			}),
			/** Their rows, for whoever draws one: the holds take no more than the ids. */
			rows: lists.flatMap((list) => (list.kind === "ready" ? (list.held.data.list.rows[0] ?? []) : [])),
			loading: lists.some(isLoading),
		}),
		[lists, places, Kind],
	);
}
export const isLoading = ({ kind }: { readonly kind: string }) => kind === "loading";

/** The @ultimate this person opened last on this device: its session. */
export const LastUltimate = shellPlugin.pageSlot<SessionId | null>("last-ultimate", {
	initial: null,
	stored: { version: 1, schema: union([SessionId, nul()]) },
});

/**
 * The @ultimate to open first: the one used last, else the first by name, of those this person may open.
 * Without one the global Ultimate, for an owner. `null` without any, `undefined` while it loads.
 */
export function useFirstUltimate(): SessionId | null | undefined {
	const [last] = usePageSlot(LastUltimate);
	const lastAt = useLocate(last === null ? undefined : { kind: "workspace", workspace: last });
	const search = last === null || lastAt.kind === "unavailable" || lastAt.kind === "failed";
	const pi = useWorkspace(search ? PI_WORKSPACE : undefined, CHILDREN);
	const children = pi.kind === "ready" ? pi.held.data.children.rows : undefined;
	const projects = useMemo(
		() =>
			(children ?? [])
				.filter(({ kind, presence }) => kind === Project.name && presence.kind === "present")
				.sort(compareNames),
		[children],
	);
	const { things, loading } = useThingsOf(projects, StandingKind);
	const standings = useHeldEach(StandingKind.contract, things, SESSION);
	const sessions = standings.flatMap((each) => (each.kind === "ready" ? (each.held.data.session ?? []) : []));
	const located = useHeldEach(
		Locate,
		sessions.map((workspace) => ({ ...NOT_ASKED, workspace })),
		LOCATED,
	);
	const root = pi.kind === "ready" ? pi.held.data.info.workspace : undefined;
	const { things: above, loading: finding } = useThingsOf(
		useMemo(() => (root === undefined ? [] : [{ workspace: root }]), [root]),
		GlobalKind,
	);
	const [global] = useHeldEach(GlobalKind.contract, above, SESSION);
	// Read on every path, as the page's read tracker counts a member read only when it is used.
	const globalSession = global?.kind === "ready" ? global.held.data.session : null;
	if (!search) return lastAt.kind === "ready" ? last : undefined;
	if (isLoading(pi) || loading || standings.some(isLoading) || located.some(isLoading)) return undefined;
	const at = located.findIndex((each) => each.kind === "ready" && each.held.data.located.kind === "ready");
	if (sessions[at] !== undefined) return sessions[at];
	if (finding || (global !== undefined && isLoading(global))) return undefined;
	return globalSession;
}
const CHILDREN = ["info", "children"] as const;
const LOCATED = ["located"] as const;

/** Pi Roam's own context, by its name: the sessions its Pinned section draws. Were it gone, a pinned one shows twice. */
const RailPins = namedContext<ReadonlySet<WorkspaceId> | undefined>("pi.coding.rail-pins", undefined);
export const useShownPins = () => useContext(RailPins);

/** The subagents of each of `sessions`, newest first; none for one whose agent this person can't read. */
export function useSubagents(sessions: readonly Pick<WorkspaceRow, "workspace">[]): {
	readonly of: ReadonlyMap<WorkspaceId, readonly SubagentRow[]>;
	readonly loading: boolean;
} {
	const { things, loading } = useThingsOf(sessions, AgentKind);
	const agents = useHeldEach(AgentKind.contract, things, SUBAGENTS);
	const of = useMemo(
		() =>
			new Map(
				agents.flatMap((agent, at) =>
					agent.kind === "ready" && things[at] ? [[things[at].workspace, agent.held.data.subagents.rows]] : [],
				),
			),
		[things, agents],
	);
	return { of, loading: loading || agents.some(isLoading) };
}

/** The machine each of `sessions` works on, by its id; none for one whose agent this person can't read. */
export function useMachinesOf(sessions: readonly Pick<WorkspaceRow, "workspace">[]): ReadonlyMap<WorkspaceId, string> {
	const { things } = useThingsOf(sessions, AgentKind);
	const agents = useHeldEach(AgentKind.contract, things, LOCATION);
	return useMemo(
		() =>
			new Map(
				agents.flatMap((agent, at) => {
					const machine = agent.kind === "ready" ? agent.held.data.location?.machine : undefined;
					return machine === undefined || !things[at] ? [] : [[things[at].workspace, machine]];
				}),
			),
		[things, agents],
	);
}
