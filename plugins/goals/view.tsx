// The project's goals: the open one with what a person may do with it, a form where there is none, and the earlier ones.
import { Markdown } from "@earendil-works/elanor-markdown/react";
import { Button, Card, Heading, Stack, Text, TextArea } from "@earendil-works/elanor-react";
import { type EpochMs, type MessagesOf, obj, str } from "@earendil-works/pi-roam/v1";
import {
	CheckIcon,
	ConfirmSheet,
	ErrorLine,
	plugin,
	RowHeading,
	RowList,
	RowNote,
	SwitchRow,
	TaskAltIcon,
	type ThingViewProps,
	useAction,
	useMe,
	useMessages,
	usePageSlot,
	WarningIcon,
} from "@earendil-works/pi-roam/v1/web";
import { TitledPage } from "@earendil-works/pi-roam/v1/web/things";
import { type ComponentProps, useState } from "react";
import { unmarked } from "../shared/first-words.ts";
import { Chevron } from "../shared/icons.tsx";
import { type Focused, useKeepFocus } from "../shared/keep-focus.ts";
import { CRITERIA_MAX, type Criterion, type Goal, type GoalsKind, LINE_MAX, type May } from "./contract.ts";
import { decidesFor, needsPerson } from "./goal.ts";
import { messages } from "./messages.ts";
import styles from "./web.module.css";

const NO_WORDS = { text: "", criteria: "" };
/** A goal's words not started yet, by its project's goals. */
const NewWords = plugin("ultimate.goals").pageSlot("new-goal", {
	initial: NO_WORDS,
	stored: { version: 1, schema: obj({ text: str(), criteria: str() }), evict: "last" },
});

const Writing = plugin("ultimate.goals").pageSlot<Focused>("writing", { initial: null });

type Props = ThingViewProps<typeof GoalsKind, ["board"]>;

export function GoalsPage({ held, thing }: Props) {
	const { t } = useMessages(messages);
	const { board } = held.data;
	const open = board?.goals.find(({ end }) => end === null);
	const ended = board?.goals.filter(({ end }) => end !== null) ?? [];
	const may = held.can.write === undefined ? "see" : board?.may;
	return (
		<TitledPage Icon={TaskAltIcon} subtitle={t("intro")} title={t("kindTitle")}>
			{board === null ? (
				<RowNote>{t("notYours")}</RowNote>
			) : open !== undefined ? (
				<OpenGoal goal={open} held={held} key={open.goal} may={may} />
			) : may === "see" ? (
				<RowNote data={{ "data-goals-none": "" }}>{t("none")}</RowNote>
			) : (
				<NewGoal held={held} thing={thing} />
			)}
			{ended.length === 0 ? null : <RowHeading>{t("earlier")}</RowHeading>}
			{ended.map((goal) => (
				<Card className={styles.card} data-goals-ended={goal.goal} key={goal.goal} padded={false}>
					<GoalSummary goal={goal} />
				</Card>
			))}
		</TitledPage>
	);
}

function NewGoal({ held, thing }: Pick<Props, "held" | "thing">) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const [{ text, criteria }, setWords] = usePageSlot(NewWords, thing);
	const [root, setRoot] = useState<HTMLElement | null>(null);
	useKeepFocus(Writing, thing, root);
	const [handsOff, setHandsOff] = useState(false);
	const [call] = useState(() => crypto.randomUUID());
	const lines = criteria.split("\n").flatMap((line) => line.trim() || []);
	const fits = lines.length <= CRITERIA_MAX && lines.every((line) => line.length <= LINE_MAX);
	const start = async () => {
		const asked = { text: text.trim(), criteria: lines, handsOff, proposed: false, call };
		const started = await action.run((ctx) => held.can.write!.start(asked, ctx));
		if (started.kind === "done") setWords(NO_WORDS);
	};
	return (
		<Stack align="stretch" className={styles.inset} data-goals-new="" gap="small" ref={setRoot}>
			<Heading level={2} size={6}>
				{t("newGoal")}
			</Heading>
			<TextArea
				aria-label={t("text")}
				maxLength={4_000}
				onValueChange={(text: string) => setWords((now) => ({ ...now, text }))}
				placeholder={t("text")}
				rows={3}
				value={text}
			/>
			<Text className={styles.label}>{t("criteria")}</Text>
			<TextArea
				aria-label={t("criteria")}
				onValueChange={(criteria: string) => setWords((now) => ({ ...now, criteria }))}
				placeholder={t("criteriaHint")}
				rows={3}
				value={criteria}
			/>
			<HandsOffRow checked={handsOff} onChange={setHandsOff} />
			<ErrorLine text={fits ? action.error : t("tooMany", CRITERIA_MAX, LINE_MAX)} />
			<Stack align="end">
				<Button
					data-goals-start=""
					disabled={text.trim() === "" || !fits}
					onClick={() => void start()}
					pending={action.pending}
				>
					{t("start")}
				</Button>
			</Stack>
		</Stack>
	);
}

/** Whether @ultimate decides in the person's place, and what that means. */
export function HandsOffRow(props: Pick<ComponentProps<typeof SwitchRow>, "checked" | "disabled" | "onChange">) {
	const { t } = useMessages(messages);
	return (
		<div className={styles.handsOff}>
			<RowList>
				<SwitchRow
					data={{ "data-goals-hands-off": "" }}
					description={t("handsOffLine")}
					label={t("handsOff")}
					{...props}
				/>
			</RowList>
		</div>
	);
}

type OpenProps = Pick<Props, "held"> & {
	readonly goal: Goal;
	readonly may: May | undefined;
	/** Long words start folded. */
	readonly folded?: boolean;
	/** With the hands-off switch; the goal's bar has its own. */
	readonly handsOff?: boolean;
};

/** The open goal with what the reader may do with it. */
export function OpenGoal({ held, goal, may, folded = false, handsOff = true }: OpenProps) {
	const { t } = useMessages(messages);
	const me = useMe();
	const action = useAction(held);
	const [ending, setEnding] = useState(false);
	const id = goal.goal;
	const own = me?.kind === "person" && [goal.by.person, goal.handsOff?.person].includes(me.person);
	const write = may === "edit" || (may === "start" && own) ? held.can.write : undefined;
	return (
		<Stack align="stretch" className={styles.inset} data-goals-open={id} gap="medium">
			<GoalSummary folded={folded} goal={goal} />
			{write === undefined ? null : (
				<>
					{handsOff ? (
						<HandsOffRow
							checked={goal.handsOff !== null && !goal.handsOff.lost}
							disabled={action.pending}
							onChange={(on) =>
								void action.run((ctx) => write.press({ goal: id, press: { kind: "handsOff", on } }, ctx))
							}
						/>
					) : null}
					<ErrorLine text={action.error} />
					<Stack align="end">
						<Button data-goals-end="" hierarchy="secondary" onClick={() => setEnding(true)}>
							{t("end")}
						</Button>
					</Stack>
				</>
			)}
			{ending && write !== undefined ? (
				<ConfirmSheet
					act={t("end")}
					onClose={() => setEnding(false)}
					onConfirm={(ctx) => write.press({ goal: id, press: { kind: "end" } }, ctx)}
					text={t("endText")}
					title={t("endTitle")}
				/>
			) : null}
		</Stack>
	);
}

/** How `end` left its goal, in a line. */
export const outcomeOf = (
	end: NonNullable<Goal["end"]>,
	t: ReturnType<typeof useMessages<(typeof messages)["namespace"], MessagesOf<typeof messages>>>["t"],
) =>
	end.outcome === "met"
		? t("outcomeMet")
		: end.outcome === "blocked"
			? t("outcomeBlocked")
			: t("outcomeEnded", end.by);

type SummaryProps = {
	readonly goal: Goal;
	/** What stands around it already says how the goal ended. */
	readonly headed?: boolean;
	/** Long words start folded. */
	readonly folded?: boolean;
};

/** A goal to read: how it ended or stands, its words, its criteria and its decisions. */
export function GoalSummary({ goal, headed = false, folded = false }: SummaryProps) {
	const { t, locale } = useMessages(messages);
	const time = (at: EpochMs) =>
		new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(at);
	const { text, by, proposed, at, criteria, decisions, handsOff, waiting, end } = goal;
	const away = decidesFor(goal);
	const lines = [
		...(waiting === "" ? [] : [t("waiting", unmarked(waiting))]),
		...(away === undefined ? [] : [t("handsOffFor", away.name)]),
		...(away === undefined || away.reminded ? [] : [t("noReminder")]),
		...(end === null && handsOff?.lost ? [t("lost", handsOff.name)] : []),
	];
	return (
		<Stack align="stretch" gap="small">
			{end === null || headed ? null : (
				<Text className={styles.outcome} data-goals-outcome={end.outcome}>
					{outcomeOf(end, t)}
				</Text>
			)}
			{folded ? <Folded text={text} /> : <Words className={styles.label} text={text} />}
			<Text className={styles.quiet}>{t(proposed ? "byProposed" : "by", by.name, time(at))}</Text>
			{lines.length === 0 ? null : (
				<Text className={styles.state} data-goals-state={needsPerson(goal) ? "waiting" : "away"}>
					{lines.join(" · ")}
				</Text>
			)}
			{end === null || end.summary === "" ? null : <Words text={end.summary} />}
			<Text className={styles.label}>{t("criteria")}</Text>
			{criteria.length === 0 ? <Text className={styles.quiet}>{t("noCriteria")}</Text> : null}
			<Criteria criteria={criteria} />
			{decisions.length === 0 ? null : (
				<details className={styles.decisions} open={end !== null || decisions.length < 4}>
					<summary>
						<Chevron />
						{`${t("decisions")} · ${decisions.length}`}
					</summary>
					<ul className={styles.list}>
						{decisions.map((one, at) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: decisions are only added.
							<li key={at}>
								<Words text={one.question} />
								<Words className={styles.picked} text={one.picked} />
								<Words className={styles.quiet} text={one.reason} />
								<Text className={styles.quiet}>
									{[...(one.for === "" ? [] : [t("decidedFor", one.for)]), time(one.at)].join(" · ")}
								</Text>
							</li>
						))}
					</ul>
				</details>
			)}
		</Stack>
	);
}

/** What somebody wrote of a goal, as Markdown; each of its lines stays one. */
const Words = (props: { readonly text: string; readonly className?: string | undefined; readonly cut?: boolean }) => (
	<div className={`${styles.words} ${props.className ?? ""}`} data-cut={props.cut ? "" : undefined}>
		<Markdown breaks text={props.text} />
	</div>
);

/** Up to here words stand whole, on about three lines. */
const SHORT = 240;

function Folded({ text }: { readonly text: string }) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(false);
	const long = text.length > SHORT || text.split("\n").length > 3;
	return (
		<div>
			<Words className={styles.label} cut={long && !open} text={text} />
			{long ? (
				<button aria-expanded={open} className={styles.more} onClick={() => setOpen(!open)} type="button">
					{t(open ? "less" : "more")}
				</button>
			) : null}
		</div>
	);
}

const STATES = { open: "stateOpen", met: "stateMet", blocked: "stateBlocked" } as const;

export const Criteria = ({ criteria }: { readonly criteria: readonly Criterion[] }) => (
	<ul className={styles.list}>
		{criteria.map((one) => (
			<CriterionLine key={one.text} one={one} />
		))}
	</ul>
);

function CriterionLine({ one: { text, state, tries } }: { readonly one: Criterion }) {
	const { t } = useMessages(messages);
	return (
		<li className={styles.criterion} data-goals-criterion={state}>
			<span aria-label={t(STATES[state])} className={styles.mark} role="img">
				{state === "met" ? <CheckIcon /> : state === "blocked" ? <WarningIcon /> : null}
			</span>
			<div>
				<Words text={text} />
				{tries === 0 || state === "met" ? null : <Text className={styles.quiet}>{t("tries", tries)}</Text>}
			</div>
		</li>
	);
}
