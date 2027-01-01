// The rows of @ultimate, a coordinator and the lander: Pi Roam's row, and below it a line of ours that says how it stands.
import { sessionOf, type ThingId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { AddIcon, HistoryIcon, homePath, NeurologyIcon, useLinks, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type RailModel, type RailRow, RailRowView } from "@earendil-works/pi-roam/v1/web/coding";
import { reasonOf, TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { createContext, type ReactNode, useContext, useMemo } from "react";
import type { Step } from "../branches/contract.ts";
import { isAway, Label, OnMachine, useStopReason } from "../branches/contract.web.ts";
import { useRunningTests } from "../crew/contract.web.ts";
import { duration } from "../shared/duration.ts";
import { Elapsed } from "../shared/elapsed.tsx";
import { unmarked } from "../shared/first-words.ts";
import { Check } from "../shared/icons.tsx";
import { useMarked, useReadTo } from "../unread/contract.web.ts";
import {
	AskingNow,
	BranchTile,
	LanderTile,
	LandingAt,
	MachinesNow,
	MinuteNow,
	NewsDot,
	TestingNow,
	UnreadEnd,
	UnreadOf,
	useInWords,
	useMachineOf,
} from "./marks.tsx";
import { messages } from "./messages.ts";
import { shellPlugin } from "./plugin.ts";
import type { OurBranch, Ours, ThingRow, WorkspaceRow } from "./projects.ts";
import styles from "./rail.module.css";
import { type Asking, isAtWork, isFinished, isUnread, restOf, type State, stateOf } from "./states.ts";
import { useStill } from "./still.ts";
import tree from "./tree.module.css";

/** Somebody hanging on the line. */
export type Item = {
	readonly branch: OurBranch;
	/** Its session's row: none before it is made, nor once it is archived. */
	readonly row: WorkspaceRow | undefined;
	readonly state: State;
};

type LanderProps = {
	readonly row: ThingRow;
	readonly model: RailModel;
	/** What it has. */
	readonly handed: readonly Item[];
	/** How the last run of the background checks stands; `null`: none. */
	readonly background: "waiting" | "running" | "passed" | "failed" | null;
};

/**
 * The lander, the project's landing line: one line, its name and at its end what it does now (landing, how many wait);
 * nothing at rest, as "Landed" below says when it last landed something. It opens its log.
 */
export function Lander({ row, model, handed, background }: LanderProps) {
	const { t } = useMessages(messages);
	const shown = useMemo<RailModel>(() => {
		const { menus } = model;
		return {
			...model,
			look: (each) => ({ ...model.look(each), lead: "icon", icon: LANDER_MARK, mark: undefined, line: LanderEnd }),
			menus: {
				...menus,
				// Moving, hiding or deleting the repository is no act on the lander: its settings have those.
				menu: (each, levels) => {
					const menu = menus.menu(each, levels);
					if (menu.kind !== "ready") return menu;
					const settings = menu.items.filter(({ icon }) => icon === "settings");
					return {
						...menu,
						items: settings.map((item) => ({ ...item, title: messages.message("landerSettings") })),
						end: [],
					};
				},
			},
		};
	}, [model]);
	const name = t("lander");
	const named = useMemo(() => ({ ...row, name }), [row, name]);
	const lands = handed.some(({ state }) => state === "landing");
	const waiting = handed.filter(({ state }) => state === "submitted").length;
	// What failed is main's, not the landing's: it gets a line of its own, as the Ultimate above all projects' state does.
	const failing = background === "failed";
	const now = useMemo(() => ({ lands, waiting }), [lands, waiting]);
	return (
		<div className={`${styles.standing} ${styles.lander}`}>
			<div
				className={`${styles.entry} ${failing ? "" : styles.oneLine}`}
				data-ultimate-row="lander"
				data-ultimate-state={lands ? "landing" : "idle"}
			>
				<LandingAt value={lands ? new Set([row.workspace]) : NOWHERE}>
					<LanderNow value={now}>
						<RailRowView model={shown} row={named} />
					</LanderNow>
				</LandingAt>
				{failing ? (
					<p className={styles.below}>
						<span className={styles.state} data-state="background-failed">
							{t("backgroundFailed")}
						</span>
					</p>
				) : null}
			</div>
		</div>
	);
}
const LANDER_MARK = { kind: "row", component: LanderTile } as const;

/** What the lander does now, at the end of its row. */
const LanderNow = createContext({ lands: false, waiting: 0 });
function LanderEnd() {
	const { t } = useMessages(messages);
	const { lands, waiting } = useContext(LanderNow);
	if (!lands && waiting === 0) return null;
	return (
		<span className={tree.end}>
			{lands ? <Word state="landing" /> : null}
			{waiting === 0 ? null : <span className={styles.age}>{t("queue", waiting)}</span>}
		</span>
	);
}
const NOWHERE: ReadonlySet<WorkspaceId> = new Set();

/** When `item` landed or was concluded. A kept one is looked at again at each start of the server, which is no news. */
export function endedAt({ branch, row }: Pick<Item, "branch" | "row">) {
	if (branch.state === "landed" && branch.last) return branch.last.at;
	return row?.presence.kind === "present" ? row.presence.touchedAt : branch.changedAt;
}

/** "Mark as read" in a row's menu: `rail.tsx` puts it first, and so it stays before @ultimate's own items. */
export const MARK_READ = shellPlugin.id("mark-read");

/**
 * `model` for @ultimate's row, whose menu also opens its memory, and at the sidebar's least detail starts a session where its
 * + is gone; the global one's + stays.
 */
export function useStandingModel(
	model: RailModel,
	workspace: WorkspaceId,
	/** None where this person may not read it. */
	thing: Ours["memory"] | undefined,
	title: "memory" | "globalMemory",
	/** The global one's: they have no row of their own. */
	automations?: ThingId,
): RailModel {
	const links = useLinks();
	const href = thing && links.href({ kind: "thing", workspace, thing });
	const listed = automations && links.href({ kind: "thing", workspace, thing: automations });
	const facts = model.source.useFacts(workspace);
	const starts =
		title === "memory" &&
		model.thingsShown === "none" &&
		facts.kind === "ready" &&
		facts.value.makes.includes(SessionWorkspace.name);
	return useMemo(() => {
		const { menus } = model;
		const memory = {
			id: shellPlugin.id("memory"),
			title: messages.message(title),
			icon: NeurologyIcon,
			danger: false,
			kind: "link",
			href: href ?? "",
		} as const;
		const items = [
			...(href === undefined ? [] : [memory]),
			...(listed === undefined
				? []
				: [
						{
							...memory,
							id: shellPlugin.id("automations"),
							title: messages.message("globalAutomations"),
							icon: HistoryIcon,
							href: listed,
						},
					]),
			...(starts
				? [
						{
							...memory,
							id: shellPlugin.id("new-session"),
							title: messages.message("newSession"),
							icon: AddIcon,
							href: homePath(["~new", workspace], CodingApp),
						},
					]
				: []),
		];
		return {
			...model,
			menus: {
				...menus,
				menu: (row, levels) => {
					const menu = menus.menu(row, levels);
					if (menu.kind !== "ready") return menu;
					const [first, ...rest] = menu.items;
					return first?.id === MARK_READ
						? { ...menu, items: [first, ...items, ...rest] }
						: { ...menu, items: [...items, ...menu.items] };
				},
			},
		};
	}, [model, href, listed, title, starts, workspace]);
}

/** How many are stuck: also where they are out of sight. */
export function Stuck({ count }: { readonly count: number }) {
	const { t } = useMessages(messages);
	return count === 0 ? null : <span className={tree.failed}>{t("stuckCount", count)}</span>;
}

/**
 * The Ultimate above all projects: its name is the wordmark, with its + and access mark beside it, and its age at the end
 * of that line; below them, while there is something to say, its state and what it asks.
 */
export function Standing({
	row,
	model,
	add,
}: {
	readonly row: WorkspaceRow;
	readonly model: RailModel;
	readonly add: ReactNode;
}) {
	const asking = useContext(AskingNow);
	const state = stateOf(row, asking, useContext(TestingNow), useContext(MinuteNow));
	const machine = useMachineOf(row.workspace);
	const wanted = useWanted(row, state);
	// The rows below stay where they are: a question that comes meanwhile keeps to the line that was there.
	const { shown } = useStill(wanted);
	const asks = shown ?? wanted;
	const title = [row.name, useRowTitle(row, state)].filter(Boolean).join("\n");
	const below = hasWord(state) || asks !== undefined || machine !== undefined;
	// Why its news is marked stands right below the name, as a second line would.
	const marked = useReasons(row) !== "";
	const own = useMemo<RailModel>(
		() => ({ ...model, look: (each) => ({ ...model.look(each), line: StandingEnd }) }),
		[model],
	);
	// Its session's name tells it apart from each project's @ultimate where agents are listed; here the wordmark alone does.
	const named = useMemo(() => ({ ...row, name: "Ultimate" }), [row]);
	return (
		<div className={styles.standing}>
			<div
				className={`${styles.entry} ${below || marked ? "" : styles.oneLine}`}
				data-ultimate-row="standing"
				data-ultimate-state={state}
				title={title}
			>
				<StandingAdd value={add}>
					<RailRowView model={own} row={named} />
				</StandingAdd>
				{below ? (
					<p className={styles.below}>
						<Word news={false} row={row} state={state} />
						{asks === undefined ? null : (
							// That it waits for this person has no word: what it asks stands there.
							<span className={styles.asks}>{asks}</span>
						)}
						{machine && <OnMachine machine={machine} />}
					</p>
				) : null}
				<Reasons row={row} />
			</div>
		</div>
	);
}

/** The + beside the global Ultimate's access mark, as a project's beside its own. */
const StandingAdd = createContext<ReactNode>(null);

/** The end of the global Ultimate's name: its +, its age, the blue dot of something new to read, and how much waits. */
function StandingEnd({ row }: { readonly row: RailRow }) {
	const { t } = useMessages(messages);
	const state = stateOf(row as WorkspaceRow, useContext(AskingNow), useContext(TestingNow), useContext(MinuteNow));
	const forYou = useContext(UnreadOf).get(row.workspace);
	const add = useContext(StandingAdd);
	return row.kind === "workspace" ? (
		<span className={tree.end}>
			{add}
			<Since row={row} state={state} />
			{isUnread(state, forYou) ? <NewsDot label={forYou?.news ? t("toRead", forYou.news) : t("unread")} /> : null}
			<UnreadEnd row={row} />
		</span>
	) : null;
}

/**
 * @ultimate on the second line of its project's row, as talking to the project is talking to it: its state and what it
 * asks; at the end the + that starts a session, if given, and its age. Only while `leadSays`.
 */
export function Lead({
	row,
	works,
	children,
}: {
	readonly row: WorkspaceRow;
	/** Whether anybody of the project works: then no age, as its squares say so. */
	readonly works: boolean;
	readonly children?: ReactNode;
}) {
	const state = stateOf(row, useContext(AskingNow), useContext(TestingNow), useContext(MinuteNow));
	const wanted = useWanted(row, state);
	// The rows below stay where they are: a question that comes meanwhile keeps to the line that was there.
	const { shown } = useStill(wanted);
	const asks = shown ?? wanted;
	return (
		<p className={`${styles.below} ${styles.lead}`}>
			<span className={styles.said}>
				<Word row={row} state={state} />
				{asks === undefined ? null : <span className={styles.asks}>{asks}</span>}
			</span>
			{children}
			{works ? null : <Since row={row} state={state} />}
		</p>
	);
}

/**
 * A coordinator, at work or finished: its label, state and age stand in the place of its title, which its link and the hover text say.
 * Below them, while there is something to say: why it is stuck, what it asks, what it waits for, what it tests or how far its landing is.
 */
export function Coordinator({ item, model }: { readonly item: Item; readonly model: RailModel }) {
	const { branch, row, state } = item;
	const wanted = useWanted(row, state);
	const { t } = useMessages(messages);
	const stopReason = useStopReason();
	const name = row?.name ?? branch.title;
	const now = useContext(MinuteNow);
	// While it works or tests, the minutes since it started stand where its age stands at rest.
	const works = row !== undefined && !isFinished(branch.state) && state !== "landing" && isAtWork(state, row);
	// In its first minute it has "started" rather than "0m".
	const span = now - branch.startedAt < 60_000 ? undefined : minutes(now - branch.startedAt);
	const working = works ? t("workingFor", span, branch.startedAt) : undefined;
	const title = [name, working, useRowTitle(row, state)].filter(Boolean).join("\n");
	const machine = useContext(MachinesNow).at(branch.machineId);
	const machineSays = machine && <OnMachine machine={machine} whole={isAway(branch)} />;
	/** Why it stopped, else why it could not start, else why its session's run failed. */
	const whyStuck = () => {
		if (branch.stopped) return stopReason(branch.stopped.reason);
		if (branch.problem !== "") return branch.problem.split("\n")[0];
		const reason = row?.presence.kind === "present" ? reasonOf(row.presence) : undefined;
		return reason && t("failedBy", reason);
	};
	const tested = useTested(row, state);
	const why = useSameHeight(
		state === "landing"
			? undefined
			: state === "waitsFor"
				? (branch.other ?? t("anotherBranch"))
				: state === "stuck"
					? whyStuck()
					: (tested ?? wanted),
		state === "stuck",
	);
	// Where ⋯ takes its place, as in every row of one line.
	const own = useMemo<RailModel>(
		() => ({ ...model, look: (each) => ({ ...model.look(each), line: AgeEnd }) }),
		[model],
	);
	const age =
		state === "landing" ? null : row === undefined || isFinished(branch.state) ? (
			<TimeAgo at={endedAt(item)} className={styles.age} />
		) : works ? (
			<span className={styles.age} data-working>
				{span ?? t("started")}
			</span>
		) : (
			<Since row={row} state={state} />
		);
	return (
		<div
			className={`${row === undefined ? styles.still : styles.entry} ${styles.oneLine} ${styles.coordinator}`}
			data-ultimate-branch={row === undefined ? state : branch.state}
			data-ultimate-row="branch"
			data-ultimate-state={state}
			title={title}
		>
			{row === undefined ? (
				<>
					<BranchTile hue={branch.hue} state={state} />
					<span className={styles.stillName}>{name}</span>
				</>
			) : (
				<AgeNow value={age}>
					<RailRowView model={own} row={row} />
				</AgeNow>
			)}
			<p className={`${styles.below} ${styles.inPlace}`}>
				<span className={styles.said}>
					{branch.topic === "" ? (
						<span aria-hidden className={styles.stillName}>
							{name}
						</span>
					) : (
						<Label {...branch} />
					)}
					<Word branch={branch} row={row} state={state} />
				</span>
				{row === undefined ? age : null}
			</p>
			{state === "landing" ? <Landing steps={branch.item?.steps ?? []} /> : null}
			{machineSays ? <p className={styles.why}>{machineSays}</p> : null}
			{why ? (
				<p className={styles.why} data-asks={why === wanted ? "" : undefined}>
					{unmarked(why)}
				</p>
			) : null}
			<Reasons row={row} />
		</div>
	);
}

/** Whole minutes, as the age writes them: "27m", "1h 5m". */
const minutes = (ms: number) => duration(Math.floor(ms / 60_000) * 60_000);

/** The end of a coordinator's row: its age, and how much waits. */
const AgeNow = createContext<ReactNode>(null);
const AgeEnd = ({ row }: { readonly row: RailRow }) => (
	<span className={tree.end}>
		{useContext(AgeNow)}
		<UnreadEnd row={row} />
	</span>
);

/** Where a landing is: which step of how many, what that does, and for how long already. */
function Landing({ steps }: { readonly steps: readonly Step[] }) {
	const { t } = useMessages(messages);
	const at = steps.findIndex(({ state }) => state === "running");
	const step = steps[at];
	// The line is there from the start, so that no row moves with the first step.
	if (step === undefined) return <p className={styles.below}>…</p>;
	const words = t(`step_${step.kind}`);
	return (
		<p className={styles.below} data-ultimate-step={at + 1}>
			<span aria-label={t("stepOf", at + 1, steps.length)} className={tree.place} role="img">
				{at + 1}/{steps.length}
			</span>
			<span className={styles.state}>{step.command === "" ? words : `${words}: ${step.command}`}</span>
			<Elapsed className={styles.age} since={step.at} />
		</p>
	);
}

/** `why`, the lines below a row; while rows stay where they are, what stood there before if it took other room. */
function useSameHeight(why: string | undefined, long: boolean): string | undefined {
	const { shown } = useStill({ why, long });
	return !shown.why === !why && shown.long === long ? why : shown.why;
}

/** What `row`'s session, which is in `state`, wants of this person. */
function useWanted(row: WorkspaceRow | undefined, state: State): string | undefined {
	const { t } = useMessages(messages);
	const need = useContext(AskingNow).you.get(row?.workspace as WorkspaceId);
	// Also while it works: what this person has to answer is said whatever else goes on.
	if ((state !== "waits" && state !== "working") || need === undefined) return undefined;
	return need.landing ? t("yourYes") : need.text;
}

/** What `row`'s session wants of this person, as a line below its row. */
export function Wanted({ row, state }: { readonly row: WorkspaceRow; readonly state: State }) {
	const wanted = useWanted(row, state);
	return wanted === undefined ? null : (
		<p className={styles.why} data-asks="">
			{wanted}
		</p>
	);
}

/** The words `Reasons` shows, "" where it shows none. The rows below stay where they are while somebody is about to press one. */
export function useReasons(row: WorkspaceRow | undefined) {
	const { reasons = [] } = useContext(UnreadOf).get(row?.workspace as WorkspaceId) ?? {};
	const { shown } = useStill(reasons.join(" · "));
	return useContext(AskingNow).you.has(row?.workspace as WorkspaceId) ? "" : shown;
}

/** Why answers in `row`'s session are unread for this person, in their agent's words; not while it asks them something, which comes first. */
export function Reasons({ row }: { readonly row: WorkspaceRow | undefined }) {
	const { ids = [] } = useContext(UnreadOf).get(row?.workspace as WorkspaceId) ?? {};
	const { t } = useMessages(messages);
	const { see } = useMarked();
	const readTo = useReadTo();
	const shown = useReasons(row);
	if (shown === "" || row === undefined) return null;
	const read = () => {
		see(ids);
		if (row.presence.kind === "present") readTo(row.workspace, row.presence.summary?.answeredAt);
	};
	return (
		<div className={styles.reason} data-read={ids.length === 0 ? "" : undefined}>
			<p className={styles.why}>{shown}</p>
			<button
				aria-label={t("markRead", row.name)}
				className={styles.read}
				onClick={read}
				title={t("markReadLine")}
				type="button"
			>
				<Check />
			</button>
		</div>
	);
}

/** What the oldest test of `row`'s session runs while it rests on that; none for who may not read its chat. */
function useTested(row: WorkspaceRow | undefined, state: State): string | undefined {
	return useRunningTests(state === "testing" && row ? sessionOf(row.workspace) : undefined)[0]?.command;
}

/** The hover text of a whole row: what is unread or waits there, and the command of its test. */
export function useRowTitle(row: WorkspaceRow | undefined, state: State): string | undefined {
	const unread = useInWords()(useContext(UnreadOf).get(row?.workspace as WorkspaceId), state);
	return [unread, useTested(row, state)].filter(Boolean).join("\n") || undefined;
}

type WordProps = {
	readonly state: State;
	readonly row?: WorkspaceRow | undefined;
	readonly branch?: Item["branch"];
	/** Whether the blue dot stands after the words; not where it stands at the end of the name's line. */
	readonly news?: boolean;
};

/** What no word says: the squares at the project's name and the tiles' corners say it, or the age. */
const SQUARES_SAY: ReadonlySet<State> = new Set(["waits", "idle", "working"]);

/** A state in words, none where its square or its age says it (working, resting); one that rests has a blue dot after them for something new to read. That it waits for this person is the number's to say. */
export function Word({ state, row, branch, news = true }: WordProps) {
	const { t } = useMessages(messages);
	const forYou = useContext(UnreadOf).get(row?.workspace as WorkspaceId);
	const isNew = isUnread(state, forYou);
	const says = isNew ? restOf(branch) : state;
	const command = useTested(row, state);
	// A coordinator's label leaves no room for it: it stands below.
	const inLine = branch === undefined && command !== undefined;
	const kept = branch?.cleanup.state === "kept";
	return (
		<>
			{SQUARES_SAY.has(says) || (kept && says === restOf(branch)) ? null : (
				<span className={styles.state} data-state={says}>
					{inLine ? `${t(says)}: ${command}` : t(says)}
				</span>
			)}
			{kept ? <span className={styles.state}>{t("kept")}</span> : null}
			{isNew && news ? <NewsDot label={t("unread")} /> : null}
		</>
	);
}

/** Whether @ultimate's line below its project's name has anything to say: a word for its state, or what it asks this person. Its blue dot stands on the name's line. */
export const leadSays = (row: WorkspaceRow, state: State, asking: Asking) =>
	hasWord(state) || ((state === "waits" || state === "working") && asking.you.has(row.workspace));

/** Whether `Word` has a word for the state of a session that has no branch; its blue dot is no word. */
const hasWord = (state: State) => !SQUARES_SAY.has(state === "unread" ? restOf(undefined) : state);

/** Since when `row`'s session rests; nothing while something works for it. */
export function Since({ row, state }: { readonly row: WorkspaceRow; readonly state: State }) {
	return isAtWork(state, row) ? null : <Touched row={row} />;
}

const Touched = ({ row }: { readonly row: WorkspaceRow }) =>
	row.presence.kind === "present" ? <TimeAgo at={row.presence.touchedAt} className={styles.age} /> : null;
