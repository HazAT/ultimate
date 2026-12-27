// The groups of a project that fold: what landed, what was concluded, and the sessions people started.
import { Button, Collapsible, IconButton } from "@earendil-works/elanor-react";
import { bool, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	AddIcon,
	homePath,
	KeyboardArrowDownIcon,
	navigate,
	useMessages,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import { type RailModel, type RailRow, RailRowView } from "@earendil-works/pi-roam/v1/web/coding";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { useContext, useMemo, useState } from "react";
import { OnMachine } from "../branches/contract.web.ts";
import { AskingNow, Folded, MinuteNow, NewsEnd, TestingNow, UnreadEnd, UnreadOf, useMachineOf } from "./marks.tsx";
import { messages } from "./messages.ts";
import { shellPlugin } from "./plugin.ts";
import type { WorkspaceRow } from "./projects.ts";
import styles from "./rail.module.css";
import { Coordinator, endedAt, type Item, Reasons, Touched, useRowTitle, Wanted } from "./rows.tsx";
import { forYouIn, stateOf } from "./states.ts";
import tree from "./tree.module.css";

/** What an opened "Landed" or "Concluded" shows before "more". */
const ENDED_SHOWN = 5;

/** Whether a project's sessions are open, and whether what landed or was concluded is: kept per person on this device. */
const Opened = shellPlugin.pageSlot<boolean>("group", { initial: true, stored: { version: 1, schema: bool() } });
const EndedOpened = shellPlugin.pageSlot<boolean>("ended", { initial: false, stored: { version: 1, schema: bool() } });

type EndedProps = {
	readonly part: string;
	readonly title: string;
	readonly items: readonly Item[];
	readonly model: RailModel;
};

/** Finished coordinators that ended one way, newest first, folded away at the end of the line. */
export function Ended({ part, title, items, model }: EndedProps) {
	const { t } = useMessages(messages);
	const [open, setOpen] = usePageSlot(EndedOpened, part);
	const [all, setAll] = useState(false);
	const forYou = forYouIn(
		useContext(UnreadOf),
		items.flatMap(({ row }) => row?.workspace ?? []),
	);
	const [newest] = items;
	if (newest === undefined) return null;
	return (
		<Collapsible.Root className={tree.ended} onOpenChange={setOpen} open={open}>
			<Collapsible.Trigger className={tree.label}>
				<KeyboardArrowDownIcon />
				{title}
				<span className={tree.number}>{items.length}</span>
				{open ? null : <Folded of={forYou} />}
				{open ? null : <TimeAgo at={endedAt(newest)} className={styles.age} />}
			</Collapsible.Trigger>
			<Collapsible.Panel className={tree.finished}>
				<ul aria-label={title} className={tree.line}>
					{(all ? items : items.slice(0, ENDED_SHOWN)).map((item) => (
						<li className={tree.branch} key={item.branch.branch}>
							<Coordinator item={item} model={model} />
						</li>
					))}
				</ul>
				{items.length > ENDED_SHOWN ? (
					<Button className={tree.moreEnded} density="compact" hierarchy="tertiary" onClick={() => setAll(!all)}>
						{all ? t("fewer") : t("more", items.length - ENDED_SHOWN)}
					</Button>
				) : null}
			</Collapsible.Panel>
		</Collapsible.Root>
	);
}

/** Pi Roam's row alone, its age at its end, where ⋯ takes its place. */
export function OneLine({ row, model }: { readonly row: WorkspaceRow; readonly model: RailModel }) {
	const own = useMemo<RailModel>(
		() => ({ ...model, look: (each) => ({ ...model.look(each), line: RowEnd }) }),
		[model],
	);
	const state = stateOf(row, useContext(AskingNow), useContext(TestingNow), useContext(MinuteNow));
	const title = useRowTitle(row, state);
	return (
		<div
			className={`${styles.entry} ${styles.oneLine}`}
			data-ultimate-row="session"
			data-ultimate-state={state}
			title={title}
		>
			<RailRowView model={own} row={row} />
			<Wanted row={row} state={state} />
			<Reasons row={row} />
		</div>
	);
}

function RowEnd({ row }: { readonly row: RailRow }) {
	const machine = useMachineOf(row.workspace);
	return row.kind === "workspace" ? (
		<span className={tree.end}>
			{machine && <OnMachine machine={machine} />}
			<NewsEnd row={row} />
			<Touched row={row} />
			<UnreadEnd row={row} />
		</span>
	) : null;
}

/** Opens the start screen of a session in `place`. */
export const startSession = (place: WorkspaceId) => navigate(homePath(["~new", place], CodingApp));

type SessionsProps = {
	/** At the sidebar's least detail: the rows alone, without their heading and its +. */
	readonly bare: boolean;
	readonly part: string;
	readonly project: WorkspaceId;
	readonly rows: readonly WorkspaceRow[];
	readonly model: RailModel;
};

/** The sessions people started, and the + to start one. */
export function Sessions({ bare, part, project, rows, model }: SessionsProps) {
	const { t } = useMessages(messages);
	const [open, setOpen] = usePageSlot(Opened, part);
	const forYou = forYouIn(
		useContext(UnreadOf),
		rows.map(({ workspace }) => workspace),
	);
	const facts = model.source.useFacts(project);
	const makes = facts.kind === "ready" && facts.value.makes.includes(SessionWorkspace.name);
	if (rows.length === 0 && (bare || !makes)) return null;
	if (bare)
		return (
			<div className={`${tree.sessions} ${tree.rows}`}>
				{rows.map((row) => (
					<OneLine key={row.workspace} model={model} row={row} />
				))}
			</div>
		);
	return (
		<Collapsible.Root className={tree.sessions} onOpenChange={setOpen} open={open}>
			<div className={styles.top}>
				{rows.length === 0 ? (
					<span className={`${tree.label} ${tree.empty}`}>{t("sessions")}</span>
				) : (
					<Collapsible.Trigger className={tree.label}>
						<KeyboardArrowDownIcon />
						{t("sessions")}
						<span className={tree.number}>{rows.length}</span>
						{open ? null : <Folded of={forYou} />}
					</Collapsible.Trigger>
				)}
				{makes ? (
					<IconButton
						aria-label={t("newSession")}
						className={styles.add}
						data-coding-new=""
						density="compact"
						hierarchy="tertiary"
						onClick={() => startSession(project)}
					>
						<AddIcon />
					</IconButton>
				) : null}
			</div>
			<Collapsible.Panel className={tree.rows}>
				{rows.map((row) => (
					<OneLine key={row.workspace} model={model} row={row} />
				))}
			</Collapsible.Panel>
		</Collapsible.Root>
	);
}
