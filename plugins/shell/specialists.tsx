// A project's specialists, below what works for @ultimate: each its row, with a key that starts a chat, and below it its chats
// on a line from its tile.
import { Button, IconButton } from "@earendil-works/elanor-react";
import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { AddIcon, ErrorLine, useLinks, useMessages, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import type { RailModel } from "@earendil-works/pi-roam/v1/web/coding";
import { useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { useContext, useState } from "react";
import type { Specialist } from "../specialists/contract.ts";
import { Shown, useStart } from "../specialists/contract.web.ts";
import { OneLine } from "./groups.tsx";
import { AskingNow, MinuteNow, SpecialistTile, TestingNow, UnreadOf } from "./marks.tsx";
import { messages } from "./messages.ts";
import type { WorkspaceRow } from "./projects.ts";
import styles from "./rail.module.css";
import { type State, stateOf } from "./states.ts";
import tree from "./tree.module.css";

/** How many chats of one show before "more", those that say something aside. */
const CHATS_SHOWN = 5;
/** What a chat beyond those is not hidden for: it needs somebody, or something goes on there. */
const SAYS: ReadonlySet<State> = new Set(["waits", "asked", "stuck", "unread", "working", "testing"]);

type Props = {
	readonly project: WorkspaceId;
	readonly thing: ThingId;
	readonly of: Specialist;
	/** Its chats that this reader has rows of, in the order of all sessions. */
	readonly rows: readonly WorkspaceRow[];
	readonly model: RailModel;
};

export function SpecialistBlock({ project, thing, of: { id, is, fault, gone }, rows, model }: Props) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const route = useRoute();
	const [shown, show] = usePageSlot(Shown, project);
	const [all, setAll] = useState(false);
	const { start, action } = useStart(project);
	const asking = useContext(AskingNow);
	const testing = useContext(TestingNow);
	const now = useContext(MinuteNow);
	const unread = useContext(UnreadOf);
	const states = rows.map((row) => stateOf(row, asking, testing, now));
	const isLoud = (row: WorkspaceRow, at: number) =>
		SAYS.has(states[at]!) || (unread.get(row.workspace)?.waits ?? 0) + (unread.get(row.workspace)?.news ?? 0) > 0;
	const quiet = rows.filter((row, at) => !isLoud(row, at));
	const target = { kind: "thing", workspace: project, thing } as const;
	const at = route.kind === "target" || route.kind === "at" ? route.target : undefined;
	const open = at?.kind === "workspace" ? at.workspace : undefined;
	const visible = all
		? rows
		: rows.filter((row, at) => isLoud(row, at) || row.workspace === open || quiet.indexOf(row) < CHATS_SHOWN);
	const isHere = at?.kind === "thing" && at.thing === thing && shown === id;
	const name = is?.name ?? id;
	const line = fault !== null ? t("specialistFault") : gone ? t("specialistGone") : is?.description;
	return (
		<section aria-label={name} className={tree.specialist} data-ultimate-specialist={id}>
			<div className={styles.top}>
				<a
					className={`${styles.still} ${tree.who}`}
					data-active={isHere ? "" : undefined}
					data-ultimate-row="specialist"
					href={links.href(target)}
					onClick={() => show(id)}
					title={line}
				>
					<SpecialistTile
						sign={is?.sign}
						state={states.some((state) => state === "working" || state === "testing") ? "working" : "idle"}
					/>
					<span className={styles.stillName}>{name}</span>
					<span className={styles.below} data-fault={fault === null ? undefined : ""}>
						<span className={styles.state}>{line}</span>
					</span>
				</a>
				{start === undefined || is === null || gone ? null : (
					<IconButton
						aria-label={t("newChatWith", name)}
						className={styles.add}
						data-ultimate-new-chat={id}
						density="compact"
						disabled={action.pending}
						hierarchy="tertiary"
						onClick={() => void start(id)}
					>
						<AddIcon />
					</IconButton>
				)}
			</div>
			<ErrorLine text={action.error} />
			{visible.length === 0 ? null : (
				<div className={`${tree.rows} ${tree.chats}`}>
					{visible.map((row) => (
						<OneLine key={row.workspace} model={model} row={row} />
					))}
				</div>
			)}
			{rows.length === visible.length && !all ? null : quiet.length <= CHATS_SHOWN ? null : (
				<Button className={tree.moreEnded} density="compact" hierarchy="tertiary" onClick={() => setAll(!all)}>
					{all ? t("fewer") : t("more", rows.length - visible.length)}
				</Button>
			)}
		</section>
	);
}
