// The list of a project's automations: a row each with its switch, and a sheet with the rest.
import { Stack } from "@earendil-works/elanor-react";
import type { EpochMs } from "@earendil-works/pi-roam/v1";
import {
	ActionRow,
	ConfirmSheet,
	ErrorLine,
	HistoryIcon,
	PickRow,
	RowList,
	RowNote,
	RowSheet,
	SwitchRow,
	type ThingViewProps,
	useAction,
	useLinks,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { TitledPage } from "@earendil-works/pi-roam/v1/web/things";
import { useState } from "react";
import { unmarked } from "../shared/first-words.ts";
import { Broken, Guard } from "../shared/guard.tsx";
import type { Actor, AutomationId, By, Schedule, ScheduleKind, Shown } from "./contract.ts";
import { messages } from "./messages.ts";
import { intervalOf } from "./schedule.ts";
import "./list.css";

type Props = ThingViewProps<typeof ScheduleKind, ["automations"]>;

export function AutomationsList({ held }: Props) {
	return (
		<Guard fallback={<Broken words={messages.message("broken")} />} what="the list of automations">
			<List held={held} />
		</Guard>
	);
}

function List({ held }: Pick<Props, "held">) {
	const { t } = useMessages(messages);
	const [opened, setOpened] = useState<AutomationId>();
	const { automations } = held.data;
	const shown = automations.find(({ automation }) => automation === opened);
	return (
		<TitledPage Icon={HistoryIcon} subtitle={t("intro")} title={t("kindTitle")}>
			{automations.length === 0 ? (
				<RowNote data={{ "data-automations-none": "" }}>{t("empty")}</RowNote>
			) : (
				<RowList>
					{automations.map((row) => (
						<AutomationRow held={held} key={row.automation} onOpen={setOpened} row={row} />
					))}
				</RowList>
			)}
			{shown === undefined ? null : (
				<AutomationSheet held={held} key={shown.automation} onClose={() => setOpened(undefined)} row={shown} />
			)}
		</TitledPage>
	);
}

/** One automation: a press on its switch pauses or resumes it. */
function AutomationRow({
	held,
	row,
	onOpen,
}: Pick<Props, "held"> & { readonly row: Shown; readonly onOpen: (automation: AutomationId) => void }) {
	const { t } = useMessages(messages);
	const words = useWords();
	const action = useAction(held);
	const { automation, state, session, sessionName } = row;
	const name = row.bar ? t("nudgeName") : unmarked(row.name);
	const write = held.can.write;
	const on = state === "on";
	const may = write !== undefined && state !== "done" && (on ? row.mayRemove : row.mayUse);
	const next = row.bar ? "bySelfNext" : "next";
	const now = on ? (row.nextAt === null ? t("waiting") : t(next, words.time(row.nextAt))) : words.state(row);
	return (
		<>
			<SwitchRow
				checked={on}
				data={{ "data-automations-row": automation, "data-automations-state": state }}
				description={[words.schedule(row.schedule), now, unmarked(sessionName) || session].join(" · ")}
				disabled={!may || action.pending}
				label={<span style={WHOLE}>{name}</span>}
				more={{
					label: t("actions", name),
					onChoose: () => onOpen(automation),
					data: { "data-automations-more": automation },
				}}
				// Without it Pi Roam dims the whole row, which everybody may read.
				onChange={(next) => {
					if (may) void action.run((ctx) => (next ? write.resume : write.pause)({ automation }, ctx));
				}}
			/>
			<ErrorLine text={action.error} />
		</>
	);
}

function AutomationSheet({
	held,
	row,
	onClose,
}: Pick<Props, "held"> & { readonly row: Shown; readonly onClose: () => void }) {
	const { t } = useMessages(messages);
	const words = useWords();
	const links = useLinks();
	const action = useAction(held);
	const [asking, setAsking] = useState(false);
	const { automation, schedule, session, madeBy, setBy } = row;
	const write = held.can.write;
	const made = words.by(madeBy);
	const set = words.by(setBy);
	return (
		<RowSheet
			data={{ "data-automations-sheet": automation }}
			Icon={HistoryIcon}
			line={words.schedule(schedule)}
			onClose={onClose}
			title={row.bar ? t("nudgeName") : unmarked(row.name)}
		>
			{({ close }) => (
				<Stack align="stretch" gap="xxSmall">
					<RowList>
						{row.bar ? (
							<RowNote>{t("nudgeAbout")}</RowNote>
						) : (
							<ValueRow description={<span style={MESSAGE}>{row.text}</span>} label={t("message")} />
						)}
						{schedule.kind === "context" ? (
							<PickRow
								data={{ "data-automations-above": "" }}
								description={t("nudgeAtLine")}
								label={t(row.bar ? "nudgeAt" : "sentAt")}
								options={ABOVE.map((above) => ({ value: String(above), label: `${above}%` }))}
								placeholder={`${schedule.above}%`}
								value={String(schedule.above)}
								{...(write !== undefined && row.mayUse
									? {
											onPick: (above: string) =>
												void action.run((ctx) =>
													write.update(
														{ automation, schedule: { kind: "context", above: Number(above) } },
														ctx,
													),
												),
										}
									: {})}
							/>
						) : null}
						<ValueRow
							href={links.href({ kind: "workspace", workspace: session })}
							label={t("session")}
							value={unmarked(row.sessionName)}
						/>
						{row.bar ? null : (
							<ValueRow
								label={t("nextTime")}
								value={row.nextAt === null ? words.state(row) : words.time(row.nextAt)}
							/>
						)}
						<ValueRow
							label={t(row.bar ? "nudgeSent" : "sent")}
							value={row.sentAt === null ? t("never") : words.time(row.sentAt)}
						/>
						<ValueRow data={{ "data-automations-by": "" }} description={made} label={t("madeBy")} />
						{set === made ? null : <ValueRow description={set} label={t("setBy")} />}
						{write === undefined || !row.mayUse || row.bar ? null : (
							<ActionRow
								data={{ "data-automations-run": automation }}
								disabled={action.pending}
								label={t("run")}
								onChoose={() => void action.run((ctx) => write.run({ automation }, ctx))}
								plain
							/>
						)}
						{write === undefined || !row.mayRemove || row.bar ? null : (
							<ActionRow
								danger
								data={{ "data-automations-delete": automation }}
								label={t("remove")}
								onChoose={() => setAsking(true)}
							/>
						)}
					</RowList>
					<ErrorLine text={action.error} />
					{asking && write !== undefined ? (
						<ConfirmSheet
							act={t("remove")}
							onClose={() => setAsking(false)}
							onConfirm={async (ctx) => {
								await write.remove({ automation }, ctx);
								close();
							}}
							text={t("removeText")}
							title={t("removeTitle")}
						/>
					) : null}
				</Stack>
			)}
		</RowSheet>
	);
}

/** The percentages offered; an agent may set another. */
const ABOVE = [20, 30, 40, 50, 60, 70, 80];

/** A long name goes on in a second line: its end may be what tells two apart. */
const WHOLE = { overflowWrap: "anywhere", whiteSpace: "normal" } as const;

/** A long message scrolls in its row, so the sheet's acts stay in reach. */
const MESSAGE = { display: "block", maxHeight: "10rem", overflowY: "auto", whiteSpace: "pre-wrap" } as const;

/** An automation's parts in the reader's language. */
function useWords() {
	const { t, locale } = useMessages(messages);
	const time = (at: EpochMs) => {
		const today = new Date(at).toDateString() === new Date().toDateString();
		return new Intl.DateTimeFormat(
			locale,
			today ? { timeStyle: "short" } : { dateStyle: "medium", timeStyle: "short" },
		).format(at);
	};
	const actor = (who: Actor): string => {
		if (who.kind === "person") return who.name;
		return who.asker === null ? t("agentOf", who.name) : t("agentFor", who.name, who.asker.name);
	};
	return {
		time,
		schedule: (schedule: Schedule): string => {
			switch (schedule.kind) {
				case "once":
					return t("once", time(schedule.at));
				case "every": {
					const { count, unit } = intervalOf(schedule.ms);
					return t("every", count, unit);
				}
				case "cron":
					return t("cron", schedule.line, schedule.timeZone);
				case "answer":
					return t("answer");
				case "context":
					return t("context", schedule.above);
			}
		},
		state: ({ state, problem }: Shown): string => {
			if (state === "done") return t("done");
			if (state === "on") return t("waiting");
			return t(problem === "none" ? "paused" : problem);
		},
		by: (by: By): string => {
			if (by.kind !== "plugin") return actor(by);
			return by.for === null ? by.name : t("pluginFor", by.name, actor(by.for));
		},
	};
}
