// The list of a project's automations: a row each with its switch, and a sheet with the rest.
import { Stack, Switch } from "@earendil-works/elanor-react";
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
	type ThingViewProps,
	useAction,
	useLinks,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { TitledPage } from "@earendil-works/pi-roam/v1/web/things";
import { useId, useState } from "react";
import { unmarked } from "../shared/first-words.ts";
import { Broken, Guard } from "../shared/guard.tsx";
import { Chevron } from "../shared/icons.tsx";
import type { Actor, AutomationId, By, Schedule, ScheduleKind, Shown } from "./contract.ts";
import styles from "./list.module.css";
import { LookKeys, LookRows, LookRuns, Setup } from "./look-sheet.tsx";
import { messages } from "./messages.ts";
import { LastLine, timeIn } from "./runs-list.tsx";
import { daysOf, intervalOf } from "./schedule.ts";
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
				<ul className={styles.list}>
					{automations.map((row) => (
						<AutomationRow held={held} key={row.automation} onOpen={setOpened} row={row} />
					))}
				</ul>
			)}
			{shown === undefined ? null : (
				<AutomationSheet held={held} key={shown.automation} onClose={() => setOpened(undefined)} row={shown} />
			)}
		</TitledPage>
	);
}

/** One automation: a press opens it, its switch pauses or resumes it. */
function AutomationRow({
	held,
	row,
	onOpen,
}: Pick<Props, "held"> & { readonly row: Shown; readonly onOpen: (automation: AutomationId) => void }) {
	const { t } = useMessages(messages);
	const words = useWords();
	const action = useAction(held);
	const id = useId();
	const { automation, state, session, sessionName, look } = row;
	const write = held.can.write;
	const on = state === "on";
	const may = write !== undefined && state !== "done" && (on ? row.mayRemove : row.mayUse);
	const next = row.bar ? "bySelfNext" : "next";
	const now = on ? (row.nextAt === null ? t("waiting") : t(next, words.time(row.nextAt))) : words.state(row);
	return (
		<li className={styles.row} data-automations-state={state}>
			<button
				className={styles.open}
				data-automations-more={automation}
				onClick={() => onOpen(automation)}
				type="button"
			>
				<span className={styles.name} id={id}>
					{row.bar ? t("nudgeName") : unmarked(row.name)}
				</span>
				<span className={styles.facts}>
					{[words.schedule(row.schedule), now, unmarked(sessionName) || session].join(" · ")}
				</span>
				{look?.last ? <LastLine failures={look.failures} last={look.last} time={words.time(look.last.at)} /> : null}
				{look?.lastNews && look.lastNews.run !== look.last?.run ? (
					<LastLine failures={0} last={look.lastNews} time={words.time(look.lastNews.at)} />
				) : null}
				<Chevron />
			</button>
			<Switch.Root
				aria-labelledby={id}
				checked={on}
				data-automations-row={automation}
				disabled={!may || action.pending}
				onCheckedChange={(next) => {
					if (may) void action.run((ctx) => (next ? write.resume : write.pause)({ automation }, ctx));
				}}
			>
				<Switch.Thumb />
			</Switch.Root>
			<ErrorLine text={action.error} />
		</li>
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
	const { automation, schedule, session, madeBy, setBy, look } = row;
	const write = held.can.write;
	const made = words.by(madeBy);
	const set = words.by(setBy);
	const rows = (
		<RowList>
			{look !== null ? null : row.bar ? (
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
										write.update({ automation, schedule: { kind: "context", above: Number(above) } }, ctx),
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
			{row.bar || look !== null ? null : (
				<ValueRow label={t("nextTime")} value={row.nextAt === null ? words.state(row) : words.time(row.nextAt)} />
			)}
			{look !== null ? null : (
				<ValueRow
					label={t(row.bar ? "nudgeSent" : "sent")}
					value={row.sentAt === null ? t("never") : words.time(row.sentAt)}
				/>
			)}
			<ValueRow data={{ "data-automations-by": "" }} description={made} label={t("madeBy")} />
			{set === made ? null : <ValueRow description={set} label={t("setBy")} />}
			{write === undefined || !row.mayUse || row.bar || look !== null ? null : (
				<ActionRow
					data={{ "data-automations-run": automation }}
					disabled={action.pending}
					label={t("run")}
					onChoose={() => void action.run((ctx) => write.run({ automation }, ctx))}
					plain
				/>
			)}
			{write === undefined || !row.mayRemove || row.bar || look !== null ? null : (
				<ActionRow
					danger
					data={{ "data-automations-delete": automation }}
					label={t("remove")}
					onChoose={() => setAsking(true)}
				/>
			)}
		</RowList>
	);
	return (
		<RowSheet
			data={{ "data-automations-sheet": automation, ...(look === null ? {} : { "data-automations-looks": "" }) }}
			Icon={HistoryIcon}
			line={
				look === null
					? words.schedule(schedule)
					: `${words.schedule(schedule)} · ${row.nextAt === null ? words.state(row) : t("next", words.time(row.nextAt))}`
			}
			onClose={onClose}
			title={row.bar ? t("nudgeName") : unmarked(row.name)}
		>
			{({ close }) => (
				<Stack align="stretch" gap="xxSmall">
					{look === null ? null : <LookKeys held={held} look={look} onRemove={() => setAsking(true)} row={row} />}
					{look === null ? (
						rows
					) : (
						<>
							<p className={styles.rule}>
								{t("tells")} {look.rule}
							</p>
							<Setup>
								{row.mayRead ? <LookRows held={held} look={look} row={row} /> : null}
								{rows}
							</Setup>
							{row.mayRead ? <LookRuns held={held} look={look} row={row} /> : null}
						</>
					)}
					<ErrorLine text={action.error} />
					{asking && write !== undefined ? (
						<ConfirmSheet
							act={t("remove")}
							onClose={() => setAsking(false)}
							onConfirm={async (ctx) => {
								await write.remove({ automation }, ctx);
								close();
							}}
							text={t(look === null ? "removeText" : "removeLook")}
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

/** A long message scrolls in its row, so the sheet's acts stay in reach. */
const MESSAGE = { display: "block", maxHeight: "10rem", overflowY: "auto", whiteSpace: "pre-wrap" } as const;

/** An automation's parts in the reader's language. */
function useWords() {
	const { t, locale } = useMessages(messages);
	const time = (at: EpochMs) => timeIn(locale, at);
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
				case "cron": {
					const { line, timeZone } = schedule;
					const found = daysOf(line);
					if (found === undefined) return t("cron", line, timeZone);
					const list = new Intl.ListFormat(locale, { type: "conjunction" });
					// 7 January 2024 was a Sunday.
					const written = (form: Intl.DateTimeFormatOptions, day: number, hour: number) =>
						new Intl.DateTimeFormat(locale, { ...form, timeZone: "UTC" }).format(
							Date.UTC(2024, 0, 7 + day, hour, found.minute),
						);
					const times = list.format(found.hours.map((hour) => written({ timeStyle: "short" }, 0, hour)));
					const { days } = found;
					const words =
						days === undefined
							? t("daily", times)
							: days.join() === "1,2,3,4,5"
								? t("weekdays", times)
								: t("weekly", list.format(days.map((day) => written({ weekday: "long" }, day, 0))), times);
					const isHere = new Intl.DateTimeFormat().resolvedOptions().timeZone === timeZone;
					return isHere ? words : `${words}, ${timeZone}`;
				}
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
