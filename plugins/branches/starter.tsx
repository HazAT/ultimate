// Who started a session: @ultimate with its tile, or another session by its name; and which session is @ultimate's own.
import { idOf, type SessionId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useHeld, useMessages, useThing, useThings, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { AboveAll, StandingKind } from "../agent/contract.ts";
import { unmarked } from "../shared/first-words.ts";
import { messages } from "./messages.ts";
import styles from "./starter.module.css";
import { UltimateName } from "./ultimate-name.tsx";

/** Keeps a line's place while it loads: a card that grows moves the whole transcript under the reader. */
export const Blank = () => <span>{"\u00a0"}</span>;

const INFO = ["info"] as const;
const SESSION = ["session"] as const;
const ABOVE = ["above"] as const;

/** Who started it: @ultimate, or another session by its name. The server names none that the reader may not open. */
export function Starter(props: { readonly session: SessionId; readonly startedBy: SessionId; readonly big?: boolean }) {
	const { startedBy, big } = props;
	const { t } = useMessages(messages);
	const { thing, project } = useStanding(props.session);
	const standing = useThing(StandingKind, props.session, thing, SESSION);
	const hold = useWorkspace(startedBy === "" ? undefined : startedBy, INFO);
	const info = hold.kind === "ready" ? hold.held.data.info : undefined;
	if (startedBy !== "" && standing.kind === "ready" && standing.held.data.session === startedBy)
		return (
			<span className={big ? `${styles.starter} ${styles.big}` : styles.starter}>
				<UltimateName inline project={project} />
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

/** Whether `session` is @ultimate's, a project's or the global one's: of that one whoever may read it is told. */
export function useIsUltimate(session: SessionId): boolean | "loading" {
	const of = useUltimateOf(session);
	return of === "loading" ? "loading" : of !== false;
}

/** Which Ultimate `session` is: a project's (that project), the one above all projects (`null`), or none (`false`). */
export function useUltimateOf(session: SessionId): WorkspaceId | null | false | "loading" {
	const { loading, thing, project } = useStanding(session);
	const standing = useThing(StandingKind, session, thing, SESSION);
	const above = useHeld(AboveAll, { session }, ABOVE);
	// Both, not the first that matches: the page's read tracker counts a member read only when it is used.
	const isOwn = standing.kind === "ready" && standing.held.data.session === session;
	const isGlobal = above.kind === "ready" && above.held.data.above;
	if (isOwn) return project;
	if (isGlobal) return null;
	return loading || (thing !== undefined && standing.kind === "loading") || above.kind === "loading"
		? "loading"
		: false;
}
