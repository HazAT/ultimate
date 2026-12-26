// The subagents of a session, in place of Pi Roam's list and with all it does: by how they stand, what each does, reported
// or failed of, a press for its tab, archive and restore, a filter once there are many.
import { Button, Collapsible, IconButton, Tooltip } from "@earendil-works/elanor-react";
import { matchesWords, type SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { SubagentRow } from "@earendil-works/pi-roam/v1/sessions";
import {
	ArchiveIcon,
	CallSplitIcon,
	ErrorLine,
	NotAvailable,
	SearchField,
	UnarchiveIcon,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { type SessionAgent, useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";
import { useTask } from "../crew/contract.web.ts";
import { failureWords } from "../shared/failure.ts";
import { Chevron } from "../shared/icons.tsx";
import { LiveWork } from "../transcript/contract.web.ts";
import { messages } from "./messages.ts";
import { Role, Tile, Time } from "./parts.tsx";
import { atWork, failureOf, stateOf, useReport } from "./standing.ts";
import styles from "./subagents.module.css";

/** With more than this a name is quicker typed than found. */
const FILTER_FROM = 8;

const LIST = ["subagents", "conversations", "main"] as const;
const ARCHIVED = ["archivedSubagents"] as const;

type Open = (conversation: ConversationKey) => void;
type ListProps = { readonly session: SessionId; readonly onOpen: Open };

export function SubagentList({ session, onOpen }: ListProps) {
	const hold = useSessionAgent(session, LIST);
	if (hold.kind === "loading") return null;
	if (hold.kind === "unavailable") return <NotAvailable />;
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	return <Listed held={hold.held} onOpen={onOpen} session={session} />;
}

const startOf = ({ run }: SubagentRow) => (run.kind === "busy" ? (run.work?.startedAt ?? 0) : 0);

/** What every row of a list gets. */
type Shared = ListProps & {
	/** Archives or restores one; none for who may not. */
	readonly archive: ((conversation: ConversationKey, archived: boolean) => void) | undefined;
	readonly pending: boolean;
	/** A model in words, where it isn't the chat's own. */
	readonly modelOf: (choice: ModelChoice | null) => string | undefined;
};

function Listed({ session, held, onOpen }: ListProps & { readonly held: SessionAgent<typeof LIST> }) {
	const { t } = useMessages(messages);
	const { run, pending, error } = useAction(held);
	const [query, setQuery] = useState("");
	const root = useRef<HTMLDivElement>(null);
	const { subagents, conversations, main } = held.data;
	const { archive: archiver } = held.can;
	const rows = subagents.rows
		.filter(({ name }) => query === "" || matchesWords(name, query))
		.toSorted((a, b) => b.lastActivityAt - a.lastActivityAt);
	const failed = rows.filter((row) => stateOf(row) === "failed");
	// Newest first by its start: one that works is active all the time, and its row would never stand still.
	const working = rows.filter(atWork).toSorted((a, b) => startOf(b) - startOf(a));
	const done = rows.filter((row) => ["done", "stopped"].includes(stateOf(row)));
	const shared: Shared = {
		session,
		onOpen,
		pending,
		modelOf: useModelWords(session, conversations.rows.find((row) => row.conversation === main)?.model ?? null),
		archive:
			archiver &&
			((conversation, archived) => void run((ctx) => archiver.archiveAgent({ conversation, archived }, ctx))),
	};
	// Not while a name is typed: it would take only those shown.
	const all =
		archiver === undefined || done.length < 2 || query !== "" ? null : (
			<Button
				data-subagents-archive-done=""
				density="compact"
				hierarchy="tertiary"
				onClick={() =>
					void run(async (ctx) => {
						for (const { conversation } of done)
							await archiver.archiveAgent({ conversation, archived: true }, ctx);
					})
				}
				pending={pending}
			>
				{t("archiveDone")}
			</Button>
		);
	// An archived row takes the focus with it: it stays in the list, so that Escape still closes it.
	// biome-ignore lint/correctness/useExhaustiveDependencies: each change of the rows can take it.
	useLayoutEffect(() => {
		if (document.activeElement === document.body || document.activeElement === null) root.current?.focus();
	}, [subagents]);
	return (
		<div className={styles.list} ref={root} tabIndex={-1}>
			{subagents.rows.length > FILTER_FROM || query !== "" ? (
				<SearchField
					data={{ "data-subagents-filter": "" }}
					onChange={setQuery}
					placeholder={t("filter")}
					value={query}
				/>
			) : null}
			<div className={styles.groups}>
				{rows.length === 0 ? <p className={styles.empty}>{t("noneFound")}</p> : null}
				<Group rows={failed} state="failed" title={t("failed")} {...shared} />
				<Group rows={working} state="working" title={t("working")} {...shared} />
				<Group action={all} rows={done} state="done" title={t("done")} {...shared} />
				<Collapsible.Root>
					<Collapsible.Trigger className={styles.fold} data-subagents-archived-fold="">
						<Chevron />
						{t("archived")}
					</Collapsible.Trigger>
					<Collapsible.Panel>
						<Archived {...shared} />
					</Collapsible.Panel>
				</Collapsible.Root>
			</div>
			<ErrorLine text={error} />
		</div>
	);
}

type GroupProps = Shared & {
	readonly rows: readonly SubagentRow[];
	readonly state: string;
	readonly title: string;
	readonly action?: ReactNode;
};

function Group({ rows, state, title, action, ...shared }: GroupProps) {
	const id = useId();
	return rows.length === 0 ? null : (
		<section aria-labelledby={id} data-subagents-group={state}>
			<div className={styles.group}>
				<span id={id}>
					{title} <span className={styles.number}>{rows.length}</span>
				</span>
				{action}
			</div>
			<ul className={styles.rows}>
				{rows.map((row) => (
					<Row key={row.conversation} row={row} {...shared} />
				))}
			</ul>
		</section>
	);
}

type RowProps = Shared & { readonly row: SubagentRow };

function Row(props: RowProps) {
	const { t } = useMessages(messages);
	const { session, row } = props;
	const { run, conversation } = row;
	const task = useTask({ session, conversation });
	const report = useReport(session, row);
	const state = stateOf(row);
	const step = run.kind === "busy" ? run.work?.step : undefined;
	const what =
		state === "failed"
			? failureWords(failureOf(row))
			: step?.kind === "tools"
				? step.names.map((tool) => tool.split("__").at(-1)).join(", ")
				: step?.kind === "thinking" || step?.kind === "compacting"
					? t(step.kind)
					: state === "done"
						? // A report still to come keeps its line empty.
							report?.line
						: t(state);
	const line = (
		<span className={styles.what} data-state={state}>
			{what}
		</span>
	);
	return (
		<Entry {...props} task={task}>
			{state === "working" ? (
				<span className={styles.doing}>
					<LiveWork conversation={conversation} lines={2} session={session}>
						{line}
					</LiveWork>
				</span>
			) : (
				line
			)}
		</Entry>
	);
}

type EntryProps = RowProps & {
	readonly task: ReturnType<typeof useTask>;
	readonly children?: ReactNode;
	readonly archived?: boolean;
};

function Entry({ row, task, children, archived = false, onOpen, archive, pending, modelOf }: EntryProps) {
	const { t } = useMessages(messages);
	const { name, conversation } = row;
	const model = modelOf(row.model);
	const act = t(archived ? "restoreOne" : "archiveOne", name);
	return (
		<li className={styles.row} data-subagents-row={name} data-subagents-state={stateOf(row)}>
			<button className={styles.open} onClick={() => onOpen(conversation)} title={name} type="button">
				<Tile state={archived ? "stopped" : stateOf(row)} task={task} />
				<span className={styles.words}>
					<span className={styles.head}>
						<span className={styles.name}>{name}</span>
						<Role task={task} />
						{row.forked ? (
							<span className={styles.fork} title={t("forked")}>
								<CallSplitIcon aria-label={t("forked")} />
							</span>
						) : null}
						{model === undefined ? null : <span className={styles.model}>{model}</span>}
					</span>
					{children}
				</span>
				<Time row={row} />
			</button>
			{archive === undefined ? null : (
				<span className={styles.act}>
					<Tooltip.Root>
						<Tooltip.Trigger
							render={
								<IconButton
									aria-label={act}
									disabled={pending}
									focusableWhenDisabled
									hierarchy="tertiary"
									onClick={() => archive(conversation, !archived)}
									{...{ [archived ? "data-subagents-restore" : "data-subagents-archive"]: name }}
								/>
							}
						>
							{archived ? <UnarchiveIcon /> : <ArchiveIcon />}
						</Tooltip.Trigger>
						<Tooltip.Portal>
							<Tooltip.Positioner>
								<Tooltip.Popup>{act}</Tooltip.Popup>
							</Tooltip.Positioner>
						</Tooltip.Portal>
					</Tooltip.Root>
				</span>
			)}
		</li>
	);
}

/** Read once the fold is open. They may be hundreds, so nothing more is read of each. */
function Archived(shared: Shared) {
	const { t } = useMessages(messages);
	const hold = useSessionAgent(shared.session, ARCHIVED);
	if (hold.kind === "loading") return null;
	if (hold.kind === "unavailable") return <p className={styles.empty}>{hold.why ?? t("unavailable")}</p>;
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	const { rows } = hold.held.data.archivedSubagents;
	if (rows.length === 0) return <p className={styles.empty}>{t("noArchived")}</p>;
	return (
		<ul className={styles.rows} data-subagents-archived="">
			{rows.map((row) => (
				<Entry archived key={row.conversation} row={row} task={null} {...shared} />
			))}
		</ul>
	);
}

function useModelWords(session: SessionId, main: ModelChoice | null): Shared["modelOf"] {
	const nameOf = useModelNames(session);
	return (choice) =>
		choice === null || (choice.provider === main?.provider && choice.model === main.model)
			? undefined
			: nameOf(choice);
}

/** A model's name as the session's providers have it, else its id. */
export function useModelNames(session: SessionId): (choice: ModelChoice) => string {
	const offered = useSessionModels(session, "own");
	return ({ provider, model }) =>
		(offered.kind === "ready" ? offered.rows : [])
			.find((row) => row.provider === provider)
			?.models.find((each) => each.model === model)?.name ?? model;
}
