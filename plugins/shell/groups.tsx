// What landed and what was concluded, folded at the end of a project's line; one-line rows of sessions, and the + that starts one.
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
import { Coordinator, endedAt, type Item, Reasons, Since, useRowTitle, Wanted } from "./rows.tsx";
import { forYouIn, stateOf } from "./states.ts";
import tree from "./tree.module.css";

/** What an opened "Landed" or "Concluded" shows before "more". */
const ENDED_SHOWN = 5;

/** Whether what landed or was concluded, or the links, are open: kept per person on this device. */
export const EndedOpened = shellPlugin.pageSlot<boolean>("ended", {
	initial: false,
	stored: { version: 1, schema: bool() },
});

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
	const asking = useContext(AskingNow);
	const testing = useContext(TestingNow);
	const now = useContext(MinuteNow);
	return row.kind === "workspace" ? (
		<span className={tree.end}>
			{machine && <OnMachine machine={machine} />}
			<NewsEnd row={row} />
			<Since row={row} state={stateOf(row, asking, testing, now)} />
			<UnreadEnd row={row} />
		</span>
	) : null;
}

/** Opens the start screen of a session in `place`. */
export const startSession = (place: WorkspaceId) => navigate(homePath(["~new", place], CodingApp));

/**
 * The + on @ultimate's row that starts a session in `project`, where this person may make one; not at the least detail,
 * but on the global Ultimate's row, whose side chats show there too.
 */
export function NewSession({
	project,
	model,
	className,
	everyDetail = false,
}: {
	readonly project: WorkspaceId;
	readonly model: RailModel;
	readonly className: string;
	readonly everyDetail?: boolean;
}) {
	const { t } = useMessages(messages);
	const facts = model.source.useFacts(project);
	// At the least detail @ultimate's menu has it instead.
	if (
		(model.thingsShown === "none" && !everyDetail) ||
		facts.kind !== "ready" ||
		!facts.value.makes.includes(SessionWorkspace.name)
	)
		return null;
	return (
		<IconButton
			aria-label={t("newSession")}
			className={`${styles.add} ${className}`}
			data-coding-new=""
			density="compact"
			hierarchy="tertiary"
			onClick={() => startSession(project)}
		>
			<AddIcon />
		</IconButton>
	);
}
