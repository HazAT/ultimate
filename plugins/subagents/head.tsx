// What stands above a subagent's chat in its tab: who it is and how it stands, who started it and the way back there, its
// task and its report. Pi Roam's tab is the chat alone, a side part no plugin can replace; so this stands around the chat
// (`Transcript`), which Pi Roam tells that it is drawn at the side.
import { Markdown } from "@earendil-works/elanor-markdown/react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { SubagentRow } from "@earendil-works/pi-roam/v1/sessions";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { TranscriptColumn, type TranscriptProps, useOpenConversation } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ComponentType, useLayoutEffect } from "react";
import { ChangesKey, Starter, TiledLabel, useBranchOf } from "../branches/contract.web.ts";
import { useTask } from "../crew/contract.web.ts";
import { EventCode } from "../shared/event-card.tsx";
import { failureWords } from "../shared/failure.ts";
import { firstWords } from "../shared/first-words.ts";
import { guarded } from "../shared/guard.tsx";
import { Return } from "../shared/icons.tsx";
import { Section } from "../shared/section-card.tsx";
import { styled } from "../shared/styled.ts";
import { ChatCorner } from "../transcript/contract.web.ts";
import { useModelNames } from "./list.tsx";
import { LiveCards } from "./live-cards.tsx";
import { messages } from "./messages.ts";
import { Role, Standing, Tile } from "./parts.tsx";
import { failureOf, stateOf, useReport } from "./standing.ts";
import styles from "./subagents.module.css";

type Of = { readonly session: SessionId; readonly conversation: ConversationKey };

const GuardedHead = guarded("the head of a subagent's tab", Head);

export function HeadedTranscript({
	BuiltIn,
	...props
}: TranscriptProps & { readonly BuiltIn: ComponentType<TranscriptProps> }) {
	const { session, conversation, revealPlacement } = props;
	const side = revealPlacement === "side";
	return (
		<>
			{conversation === undefined ? null : (
				<ChatCorner conversation={conversation} session={session}>
					{side ? null : <ChangesKey at="chat" session={session} />}
				</ChatCorner>
			)}
			{side && conversation !== undefined ? (
				<GuardedHead conversation={conversation} key={conversation} session={session} />
			) : null}
			{conversation === undefined ? null : <LiveCards conversation={conversation} session={session} />}
			<BuiltIn {...props} />
		</>
	);
}

const ALL = ["subagents", "archivedSubagents", "main"] as const;

function Head({ session, conversation }: Of) {
	const hold = useSessionAgent(session, ALL);
	if (hold.kind !== "ready") return null;
	const { subagents, archivedSubagents, main } = hold.held.data;
	const own = (row: SubagentRow) => row.conversation === conversation;
	const row = subagents.rows.find(own);
	const archived = row === undefined ? archivedSubagents.rows.find(own) : undefined;
	const shown = row ?? archived;
	return shown === undefined ? null : (
		<Card archived={archived !== undefined} main={main} row={shown} session={session} />
	);
}

type CardProps = {
	readonly session: SessionId;
	readonly row: SubagentRow;
	readonly archived: boolean;
	readonly main: ConversationKey | null;
};

function Card({ session, row, archived, main }: CardProps) {
	const { t, locale } = useMessages(messages);
	const task = useTask({ session, conversation: row.conversation });
	const report = useReport(session, row);
	const nameOf = useModelNames(session);
	const state = stateOf(row);
	const { model } = row;
	const said = task?.task ? task.entry : undefined;
	// The row below has the task: the message that brought it would say it again.
	useLayoutEffect(() => {
		if (said === undefined) return;
		return styled(`[data-transcript="${row.conversation}"] [data-row-key="e:${said}"] { display: none; }`);
	}, [row.conversation, said]);
	return (
		<TranscriptColumn>
			<section className={styles.card} data-ultimate-subagent={row.name}>
				<header className={styles.who}>
					<Tile state={state} task={task} />
					<div className={styles.words}>
						<div className={styles.head}>
							<h2 className={styles.name} title={row.name}>
								{row.name}
							</h2>
							<div className={styles.stands}>
								<Role task={task} />
								<Standing row={row} />
							</div>
						</div>
						<div className={styles.about}>
							<span className={styles.starter}>
								{t("startedBy")} <Back main={main} session={session} />
							</span>
							{task ? <span>{clock(task.at, locale)}</span> : null}
							{model === null ? null : (
								<span>
									{nameOf(model)}
									{model.thinking === "off" ? null : ` ${model.thinking}`}
								</span>
							)}
							{archived ? <span>{t("archived")}</span> : null}
						</div>
					</div>
				</header>
				{task === null || task?.task === "" ? null : (
					<Words label={t("task")} line={firstWords(task?.task ?? "")} text={task?.task} />
				)}
				{state === "failed" ? (
					<Words failed label={t("failed")} line={failureWords(failureOf(row))} text={failureOf(row)} />
				) : report?.text ? (
					<Words label={t("report")} line={report.line} text={report.text} />
				) : (
					// Its place, so that nothing moves once it is there.
					<div className={styles.later}>
						<Section
							detail={state === "done" && report === undefined ? "\u00a0" : t(`report_${state}`)}
							label={t("report")}
						/>
					</div>
				)}
			</section>
		</TranscriptColumn>
	);
}

/** A row that opens to all of `text`; its line keeps its place until that is read. */
function Words({
	label,
	line,
	text,
	failed,
}: {
	readonly label: string;
	readonly line: string | undefined;
	readonly text: string | undefined;
	readonly failed?: boolean;
}) {
	if (text === undefined)
		return (
			<div className={styles.later}>
				<Section detail={"\u00a0"} label={label} />
			</div>
		);
	return (
		<div data-failed={failed ? "" : undefined} data-ultimate-words={label}>
			<Section detail={line} label={label}>
				<div className={styles.text}>{failed ? <EventCode>{text}</EventCode> : <Markdown text={text} />}</div>
			</Section>
		</div>
	);
}

/** Who started it, which is the chat of its session, and the way there. */
function Back({ session, main }: { readonly session: SessionId; readonly main: ConversationKey | null }) {
	const { t } = useMessages(messages);
	const open = useOpenConversation();
	const branch = useBranchOf(session, session);
	const who =
		branch !== undefined && branch !== "loading" && branch.topic !== "" ? (
			<TiledLabel {...branch} />
		) : (
			<Starter session={session} startedBy={session} />
		);
	if (open === undefined || main === null) return who;
	return (
		<button className={styles.back} onClick={() => open(main)} title={t("backTo")} type="button">
			{who}
			<Return />
		</button>
	);
}

function clock(at: number, locale: string | undefined): string {
	const today = new Date(at).toDateString() === new Date().toDateString();
	return new Date(at).toLocaleString(locale, {
		hour: "2-digit",
		minute: "2-digit",
		hourCycle: "h23",
		...(today ? {} : { day: "numeric", month: "short" }),
	});
}
