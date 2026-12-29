// A session's mark in the sidebar, and what it is told from beyond the session's own row.
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { RailRow } from "@earendil-works/pi-roam/v1/web/coding";
import { createContext, type ReactNode, useContext } from "react";
import { hueClass, type Machines, type ProjectLook, ProjectSign, useProject } from "../branches/contract.web.ts";
import { Branch, Merge } from "../shared/icons.tsx";
import { UltimateMark } from "../shared/mark.tsx";
import type { Sign } from "../specialists/contract.ts";
import { HUE, SignOf } from "../specialists/contract.web.ts";
import { messages } from "./messages.ts";
import type { Global, OurBranch, Ours } from "./projects.ts";
import styles from "./rail.module.css";
import {
	type Asking,
	type ForYou,
	isUnread,
	NOTHING_FOR_YOU,
	restOf,
	type State,
	stateOf,
	type Testing,
	type Unreads,
} from "./states.ts";

export const AskingNow = createContext<Asking>({ you: new Map(), all: new Set() });
/** What is unread for this person, by session. */
export const UnreadOf = createContext<Unreads>(new Map());
export const TestingNow = createContext<Testing>({});
/** The time, a minute at a time. */
export const MinuteNow = createContext(0);
/** The machines of the project it is drawn in, and which one each of its sessions that are no branches works on, by its id. */
export const MachinesNow = createContext<Machines & { readonly of: ReadonlyMap<WorkspaceId, string> }>({
	at: () => undefined,
	others: false,
	of: new Map(),
});
export const useMachineOf = (session: WorkspaceId) => {
	const { at, of } = useContext(MachinesNow);
	return at(of.get(session) ?? "");
};
/** The projects whose lander lands something now. */
export const LandingAt = createContext<ReadonlySet<WorkspaceId>>(new Set());
/**
 * What we know of a session beyond its row: that it is @ultimate, or its branch, or a specialist's chat; and the places
 * with an Ultimate, whose other sessions are side chats beside it.
 */
type Known = {
	readonly ultimate: ReadonlySet<WorkspaceId>;
	readonly branches: ReadonlyMap<WorkspaceId, OurBranch>;
	readonly chats: ReadonlySet<WorkspaceId>;
	readonly beside: ReadonlySet<WorkspaceId>;
};
export const KnownOf = createContext<Known>({
	ultimate: new Set(),
	branches: new Map(),
	chats: new Set(),
	beside: new Set(),
});

export function knownOf(ours: readonly Ours[], global: Global | undefined): Known {
	return {
		ultimate: new Set([
			...ours.flatMap(({ ultimate }) => ultimate ?? []),
			...(global === undefined ? [] : [global.row.workspace]),
		]),
		branches: new Map(ours.flatMap(({ branches }) => branches.map((each) => [each.session as WorkspaceId, each]))),
		chats: new Set(ours.flatMap(({ specialists }) => specialists.flatMap(({ chats }) => chats as WorkspaceId[]))),
		beside: new Set([
			...ours.flatMap(({ row, ultimate }) => (ultimate === null ? [] : [row.workspace])),
			...(global === undefined ? [] : [global.pi]),
		]),
	};
}

/** A session's mark. One component for the page's life, so that a landing's step draws no other row again. */
export function Mark({ row }: { readonly row: RailRow }) {
	const asking = useContext(AskingNow);
	const testing = useContext(TestingNow);
	const known = useContext(KnownOf);
	const now = useContext(MinuteNow);
	if (row.kind !== "workspace") return null;
	const branch = known.branches.get(row.workspace);
	const stands = stateOf(row, asking, testing, now, branch);
	// That an answer is new is said beside the mark.
	const state = stands === "unread" ? restOf(branch) : stands;
	if (known.ultimate.has(row.workspace)) return <Tile state={state} />;
	if (branch !== undefined) return <BranchTile hue={branch.hue} state={state} />;
	// A specialist's chat hangs on the line from its tile.
	const parent = row.path.at(-2);
	const isSide = parent !== undefined && known.beside.has(parent) && !known.chats.has(row.workspace);
	return isSide ? <SideTile state={state} /> : <Node state={state} />;
}

const SILENT: ReadonlySet<State> = new Set(["idle", "landed", "concluded"]);

/** A state's mark, named where there is something to say. */
export function Dot({
	state,
	className = styles.dot,
	children,
}: {
	readonly state: State;
	readonly className?: string | undefined;
	readonly children?: ReactNode;
}) {
	const { t } = useMessages(messages);
	return SILENT.has(state) ? (
		<span aria-hidden className={className} data-state={state}>
			{children}
		</span>
	) : (
		<span aria-label={t(state)} className={className} data-state={state} role="img">
			{children}
		</span>
	);
}

/** How much waits for this person; nothing where nothing does. */
export function Count({ of }: { readonly of: number }) {
	const { t } = useMessages(messages);
	const words = t("waitForYou", of);
	return of === 0 ? null : (
		<span aria-label={words} className={styles.count} data-ultimate-count={of} role="img" title={words}>
			{shortOf(of)}
		</span>
	);
}

/** Something new to read: the blue dot everybody knows. */
export function NewsDot({ label }: { readonly label: string }) {
	return (
		<span
			aria-label={label}
			className={styles.news}
			data-state="unread"
			data-ultimate-news=""
			role="img"
			title={label}
		/>
	);
}

/** Both, where the rows that say it are folded away: whether an answer is marked for this person, and how much waits. */
export function Folded({ of: { waits, news } }: { readonly of: ForYou }) {
	const { t } = useMessages(messages);
	return waits + news === 0 ? null : (
		<span className={styles.forYou} data-ultimate-for-you="">
			{news === 0 ? null : <NewsDot label={t("toRead", news)} />}
			<Count of={waits} />
		</span>
	);
}

/** The same in words, for the hover text of a whole row, whose link lies over its marks; `undefined` where nothing is. */
export function useInWords(): (of: ForYou | undefined, state?: State) => string | undefined {
	const { t } = useMessages(messages);
	return (of = NOTHING_FOR_YOU, state) => {
		const read = of.news > 0 ? [t("toRead", of.news)] : state === "unread" ? [t("unread")] : [];
		return [...(of.waits > 0 ? [t("waitForYou", of.waits)] : []), ...read].join(", ") || undefined;
	};
}

/** `count` as it fits where a number of two digits does. */
export const shortOf = (count: number) => (count > 99 ? "99+" : `${count}`);

/** The same at the end of a session's row. */
export const UnreadEnd = ({ row }: { readonly row: RailRow }) => (
	<Count of={useContext(UnreadOf).get(row.workspace)?.waits ?? 0} />
);

/** Something new to read at the end of a row that has no line of ours below it: the word that it rests, then the blue dot. */
export function NewsEnd({ row }: { readonly row: RailRow }) {
	const { t } = useMessages(messages);
	const known = useContext(KnownOf);
	const asking = useContext(AskingNow);
	const testing = useContext(TestingNow);
	const now = useContext(MinuteNow);
	const forYou = useContext(UnreadOf).get(row.workspace);
	const branch = known.branches.get(row.workspace);
	if (row.kind !== "workspace" || !isUnread(stateOf(row, asking, testing, now, branch), forYou)) return null;
	return (
		<span className={styles.newsEnd}>
			{t(restOf(branch))}
			<NewsDot label={t("unread")} />
		</span>
	);
}

/**
 * The head of the project it is drawn in: its sign, and what it says at its end: what there is for this person, how many
 * agents work, and how many commands run for sessions whose agents may rest (`runsIn`).
 */
export const HeadNow = createContext<{
	readonly look: ProjectLook;
	readonly here: boolean;
	readonly forYou: ForYou;
	readonly working: { readonly agents: number; readonly runs: number };
	/** @ultimate's age, where nothing stands below the name. */
	readonly age?: ReactNode;
}>({ look: { hue: 0, icon: null }, here: false, forYou: NOTHING_FOR_YOU, working: { agents: 0, runs: 0 } });

export function HeadSign({ row }: { readonly row: RailRow }) {
	const { look, here } = useContext(HeadNow);
	return <ProjectSign look={look} name={row.name} quiet={!here} />;
}

/** Its end, drawn. What there is for this person stands last, so that it keeps its place whoever works. */
export function HeadEnd() {
	const { t } = useMessages(messages);
	const { forYou, working, age } = useContext(HeadNow);
	const all = working.agents + working.runs;
	const words = t("atWork", working.agents, working.runs);
	return (
		<span className={styles.headEnd}>
			{all === 0 ? null : (
				<span aria-label={words} className={styles.working} data-ultimate-working={all} role="img" title={words}>
					<Dot state="working" />
					{all > 99 ? "99+" : all}
				</span>
			)}
			{age}
			<Folded of={forYou} />
		</span>
	);
}

/** What a tile's corner says of `state`: what the session does. That an answer is new stands beside it. */
const atWork = (state: State): State => (state === "unread" ? "idle" : state);

/** A coordinator's mark: a tile as @ultimate's in its label's colour, with what it does in its corner. */
export function BranchTile({ hue, state }: Pick<OurBranch, "hue"> & { readonly state: State }) {
	return (
		<span className={`${styles.tile} ${styles.branchTile} ${hueClass}`} data-hue={hue ?? undefined}>
			<Branch />
			<Dot className={`${styles.dot} ${styles.presence}`} state={atWork(state)} />
		</span>
	);
}

/** A specialist's mark: a tile with its sign, and whether it works in one of its chats. */
export function SpecialistTile({ sign, state }: { readonly sign: Sign | undefined; readonly state: State }) {
	return (
		<span className={`${styles.tile} ${styles.branchTile} ${hueClass}`} data-hue={HUE}>
			<SignOf sign={sign} />
			<Dot className={`${styles.dot} ${styles.presence}`} state={atWork(state)} />
		</span>
	);
}

/** The mark of a session a person started: what it does. */
const Node = ({ state }: { readonly state: State }) => <Dot className={`${styles.dot} ${styles.node}`} state={state} />;

/** The lander's mark: it is code, no session. */
export function LanderTile({ row }: { readonly row: RailRow }) {
	const lands = useContext(LandingAt).has(row.workspace);
	return (
		<span className={`${styles.tile} ${styles.landerTile}`}>
			<Merge />
			<Dot className={`${styles.dot} ${styles.presence}`} state={lands ? "landing" : "idle"} />
		</span>
	);
}

/** A side chat's mark: @ultimate's in grey, as it is Ultimate in a chat beside the project's own. */
export function SideTile({ state }: { readonly state: State }) {
	return (
		<span className={`${styles.tile} ${styles.markTile} ${styles.sideTile}`} data-ultimate-side="">
			<UltimateMark quiet />
			<Dot className={`${styles.dot} ${styles.presence}`} state={atWork(state)} />
		</span>
	);
}

/** @ultimate's mark, with what it does in its corner. */
export function Tile({ state, project }: { readonly state: State; readonly project?: WorkspaceId | undefined }) {
	const known = useProject(project);
	return (
		<span className={`${styles.tile} ${styles.markTile}`}>
			{project === undefined ? <UltimateMark /> : known && <ProjectSign look={known.look} name={known.name} />}
			<Dot className={`${styles.dot} ${styles.presence}`} state={atWork(state)} />
		</span>
	);
}
