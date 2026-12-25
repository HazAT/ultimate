// A session's mark in the sidebar, and what it is told from beyond the session's own row.
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { RailRow } from "@earendil-works/pi-roam/v1/web/coding";
import { createContext, type ReactNode, useContext } from "react";
import { hueClass, type Machines } from "../branches/contract.web.ts";
import { Branch, Merge } from "../shared/icons.tsx";
import { messages } from "./messages.ts";
import type { Global, OurBranch, Ours } from "./projects.ts";
import styles from "./rail.module.css";
import {
	type Asking,
	type ForYou,
	NOTHING_FOR_YOU,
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
/** What we know of a session beyond its row: that it is @ultimate, or its branch. */
type Known = { readonly ultimate: ReadonlySet<WorkspaceId>; readonly branches: ReadonlyMap<WorkspaceId, OurBranch> };
export const KnownOf = createContext<Known>({ ultimate: new Set(), branches: new Map() });

export function knownOf(ours: readonly Ours[], global: Global | undefined): Known {
	return {
		ultimate: new Set([
			...ours.flatMap(({ ultimate }) => ultimate ?? []),
			...(global === undefined ? [] : [global.row.workspace]),
		]),
		branches: new Map(ours.flatMap(({ branches }) => branches.map((each) => [each.session as WorkspaceId, each]))),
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
	const state = stateOf(row, asking, testing, now, branch);
	if (known.ultimate.has(row.workspace)) return <Tile state={state} />;
	return branch === undefined ? <Node state={state} /> : <BranchTile hue={branch.hue} state={state} />;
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

/** What there is for this person: a small square for what is only to be read, a number for what waits for them; nothing where nothing is. */
export function Count({ of: { waits, news } }: { readonly of: ForYou }) {
	const { t } = useMessages(messages);
	const toRead = t("toRead", news);
	const waiting = t("waitForYou", waits);
	return waits + news === 0 ? null : (
		<span className={styles.forYou} data-ultimate-for-you="">
			{news === 0 ? null : (
				<span aria-label={toRead} className={styles.news} data-ultimate-news={news} role="img" title={toRead} />
			)}
			{waits === 0 ? null : (
				<span aria-label={waiting} className={styles.count} data-ultimate-count={waits} role="img" title={waiting}>
					{shortOf(waits)}
				</span>
			)}
		</span>
	);
}
/** The same in words, for the hover text of a whole row, whose link lies over its marks; `undefined` where nothing is. */
export function useInWords(): (of: ForYou | undefined) => string | undefined {
	const { t } = useMessages(messages);
	return ({ waits, news } = NOTHING_FOR_YOU) =>
		[...(waits > 0 ? [t("waitForYou", waits)] : []), ...(news > 0 ? [t("toRead", news)] : [])].join(", ") ||
		undefined;
}

/** `count` as it fits where a number of two digits does. */
export const shortOf = (count: number) => (count > 99 ? "99+" : `${count}`);

/** The same at the end of a session's row. */
export const UnreadEnd = ({ row }: { readonly row: RailRow }) => (
	<Count of={useContext(UnreadOf).get(row.workspace) ?? NOTHING_FOR_YOU} />
);

/** What the head of the project it is drawn in says at its end: what there is for this person, and how many agents work. */
export const HeadNow = createContext({ forYou: NOTHING_FOR_YOU, working: 0 });

/** The same, drawn. The agents' number keeps its room, so that the other one stands still. */
export function HeadEnd() {
	const { t } = useMessages(messages);
	const { forYou, working } = useContext(HeadNow);
	return (
		<span className={styles.headEnd}>
			<Count of={forYou} />
			<span className={styles.working}>
				{working === 0 ? null : (
					<span aria-label={t("agentsWorking", working)} data-ultimate-working={working} role="img">
						<Dot state="working" />
						{working > 99 ? "99+" : working}
					</span>
				)}
			</span>
		</span>
	);
}

/** A coordinator's mark: a tile as @ultimate's in its label's colour, with what it does in its corner. */
export function BranchTile({ hue, state }: Pick<OurBranch, "hue"> & { readonly state: State }) {
	return (
		<span className={`${styles.tile} ${styles.branchTile} ${hueClass}`} data-hue={hue ?? undefined}>
			<Branch />
			<Dot className={`${styles.dot} ${styles.presence}`} state={state} />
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

/** @ultimate's mark, with what it does in its corner. */
export function Tile({ state }: { readonly state: State }) {
	return (
		<span className={styles.tile}>
			<span aria-hidden>U</span>
			<Dot className={`${styles.dot} ${styles.presence}`} state={state} />
		</span>
	);
}
