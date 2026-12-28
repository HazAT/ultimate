// Who started a session: @ultimate with its tile, or another session by its name; and which session is @ultimate's own.
import { idOf, type SessionId } from "@earendil-works/pi-roam/v1";
import { useMessages, useThing, useThings, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { GlobalKind, StandingKind } from "../agent/contract.ts";
import { unmarked } from "../shared/first-words.ts";
import { UltimateMark } from "../shared/mark.tsx";
import { messages } from "./messages.ts";
import styles from "./starter.module.css";

/** Keeps a line's place while it loads: a card that grows moves the whole transcript under the reader. */
export const Blank = () => <span>{"\u00a0"}</span>;

/** @ultimate's mark, as high as a line of text. */
export const UltimateSign = () => (
	<span aria-hidden className={styles.tile}>
		<UltimateMark />
	</span>
);

/** The same in grey: Ultimate in a chat beside @ultimate's own, a side chat. */
export const SideSign = () => (
	<span aria-hidden className={`${styles.tile} ${styles.side}`}>
		<UltimateMark quiet />
	</span>
);

/** Ultimate's name in wide capitals, as in the sidebar, in the size of its place. A screen reader says the word. */
export const Wordmark = () => (
	<span aria-label="Ultimate" className={styles.wordmark} role="img">
		ULTIMATE
	</span>
);

const INFO = ["info"] as const;
const SESSION = ["session"] as const;

/** Who started it: @ultimate, or another session by its name. The server names none that the reader may not open. */
export function Starter(props: { readonly session: SessionId; readonly startedBy: SessionId; readonly big?: boolean }) {
	const { startedBy, big } = props;
	const { t } = useMessages(messages);
	const { thing } = useStanding(props.session);
	const standing = useThing(StandingKind, props.session, thing, SESSION);
	const hold = useWorkspace(startedBy === "" ? undefined : startedBy, INFO);
	const info = hold.kind === "ready" ? hold.held.data.info : undefined;
	if (startedBy !== "" && standing.kind === "ready" && standing.held.data.session === startedBy)
		return (
			<span className={styles.starter}>
				<UltimateSign />
				{big ? (
					<span className={styles.big}>
						<Wordmark />
					</span>
				) : (
					<span>@ultimate</span>
				)}
			</span>
		);
	if (startedBy !== "" && hold.kind === "loading") return <Blank />;
	return (
		<span className={styles.starter}>
			<span>{info?.present ? unmarked(info.name) : t("anotherSession")}</span>
		</span>
	);
}

/** The project's @ultimate in effect at `session`, and the project. */
export function useStanding(session: SessionId) {
	const list = useThings(session, { kind: StandingKind });
	const row = list.kind === "ready" ? list.rows.findLast((each) => !each.hidden) : undefined;
	const thing = row === undefined ? undefined : idOf(StandingKind, row);
	return { loading: list.kind === "loading", thing, project: row?.from ?? session };
}

/** Whether `session` is @ultimate's, a project's or the global one's: of that one only owners are told. */
export function useIsUltimate(session: SessionId): boolean | "loading" {
	const { loading, thing } = useStanding(session);
	const standing = useThing(StandingKind, session, thing, SESSION);
	const hold = useWorkspace(session, INFO);
	const parent = hold.kind === "ready" ? hold.held.data.info.parent : null;
	const above = useThings(parent ?? session, { kind: GlobalKind });
	const row = above.kind === "ready" ? above.rows.at(-1) : undefined;
	const global = useThing(GlobalKind, parent ?? session, row && idOf(GlobalKind, row), SESSION);
	// Both, not the first that matches: the page's read tracker counts a member read only when it is used.
	const isIt = [standing, global].map((each) => each.kind === "ready" && each.held.data.session === session);
	if (isIt.includes(true)) return true;
	return loading ||
		(thing !== undefined && standing.kind === "loading") ||
		hold.kind === "loading" ||
		above.kind === "loading" ||
		(row !== undefined && global.kind === "loading")
		? "loading"
		: false;
}
