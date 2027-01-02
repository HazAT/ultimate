// A project with @ultimate, as a tree: one line drops from @ultimate's tile, the sessions people started hang on it first,
// then everybody working for it, each with their helpers one step further in. The line ends in what landed and what was
// concluded; below it stand the project's things. Things of the project's own plugins stand apart, below the tree, at every detail.
import { type EpochMs, type KindName, sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ErrorLine, useMessages, useNarrowViewport } from "@earendil-works/pi-roam/v1/web";
import {
	type CodingRailSection,
	type RailModel,
	type RailRow,
	RailRowView,
} from "@earendil-works/pi-roam/v1/web/coding";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { type CSSProperties, memo, useContext, useMemo } from "react";
import { StandingKind } from "../agent/contract.ts";
import { type BranchId, RepositoryKind } from "../branches/contract.ts";
import { type Elsewhere, isAway, OnMachine, useElsewhere } from "../branches/contract.web.ts";
import { GoalsKind } from "../goals/contract.ts";
import { unmarked } from "../shared/first-words.ts";
import { SpecialistsKind } from "../specialists/contract.ts";
import { HUE as SPECIALIST_HUE } from "../specialists/contract.web.ts";
import { Apps } from "./apps.tsx";
import type { AppsOrders } from "./apps-order.ts";
import { Ended, NewSession, OneLine } from "./groups.tsx";
import { Helpers } from "./helpers.tsx";
import { Links } from "./links.tsx";
import {
	AskingNow,
	type AtWork,
	Count,
	HeadNow,
	MachinesNow,
	MinuteNow,
	TestingNow,
	UnreadOf,
	useAtWorkInWords,
	useInWords,
} from "./marks.tsx";
import { messages } from "./messages.ts";
import type { Fold } from "./on-top.ts";
import { byNeed, foldedOf, helpersOf } from "./order.ts";
import { useOwnNames } from "./own-names.ts";
import { useTellGroup } from "./project-groups.tsx";
import {
	type Global,
	type Ours,
	type ThingRow,
	useMachinesOf,
	useShownPins,
	useSubagents,
	type WorkspaceRow,
} from "./projects.ts";
import styles from "./rail.module.css";
import { Repo } from "./repo.tsx";
import {
	Coordinator,
	endedAt,
	type Item,
	Lander,
	Lead,
	leadSays,
	Reasons,
	Standing,
	Stuck,
	useReasons,
	useStandingModel,
	Word,
} from "./rows.tsx";
import { SpecialistBlock } from "./specialists.tsx";
import {
	type Asking,
	forYouIn,
	goalWaits,
	isAtWork,
	isFinished,
	isUnread,
	NOTHING_FOR_YOU,
	type State,
	stateOf,
	useAsked,
	useThere,
} from "./states.ts";
import { useStill } from "./still.ts";
import { Gone, type Tab, useTellTabs } from "./tabs-now.ts";
import tree from "./tree.module.css";

/** Helpers that stay rows, on a desktop and on a phone, whose rows are twice as high. */
const ROWS = 3;
const PHONE_ROWS = 1;

type BlockProps = {
	readonly project: Ours;
	/** Pi Roam's model with our marks, and the one for the rows drawn here. */
	readonly model: RailModel;
	readonly own: RailModel;
	readonly Places: CodingRailSection["component"] | undefined;
	/** The orders of the apps; none until they are known. */
	readonly orders: AppsOrders | undefined;
	/** Whether the page is in it. */
	readonly here: boolean;
	readonly fold: Fold;
	readonly turn: (project: WorkspaceId) => void;
	/** Hidden in its folded group. */
	readonly shut?: boolean;
};

/** Memoized: a session that says something new draws only its own project again. */
export const ProjectBlock = memo(function ProjectBlock({
	project,
	model,
	own: rowModel,
	Places,
	orders,
	here,
	fold,
	turn,
	shut = false,
}: BlockProps) {
	const { t } = useMessages(messages);
	const { row, look, ultimate, memory, github, branches, lander, background, goal, specialists, specialistsThing } =
		project;
	const open = fold === "open";
	const answer = model.source.useRowLevel(row.workspace, row.path);
	const level = answer.kind === "ready" ? model.level(answer.value) : undefined;
	// Held while it is folded, too: rows that come only after it unfolded would push the others in the middle of their way.
	const listed = model.source.useThings(row.workspace);
	const grouping = model.source.useGrouping();
	const pins = useShownPins();
	const inWords = useInWords();
	const atWorkInWords = useAtWorkInWords();
	const there = useThere(branches);
	const narrow = useNarrowViewport();
	const now = useContext(MinuteNow);
	const rows = new Map(level?.sessions.map((each) => [each.workspace, plainly(each as WorkspaceRow)]));
	const shownRow = (session: WorkspaceId) => (pins?.has(session) ? undefined : rows.get(session));
	const standing = ultimate === null ? undefined : shownRow(ultimate);
	const flyingRows = branches.flatMap(({ session, state }) =>
		session === null || isFinished(state) ? [] : (shownRow(session) ?? []),
	);
	const workers = [...(standing ? [standing] : []), ...flyingRows];
	const { you } = useContext(AskingNow);
	const all = useAsked(workers, you);
	const asking = useMemo<Asking>(() => ({ you, all }), [you, all]);
	const testing = useContext(TestingNow);
	const unreads = useContext(UnreadOf);

	const items = new Map<BranchId, Item>();
	for (const branch of branches) {
		const { session, state } = branch;
		const each = session === null ? undefined : rows.get(session);
		const add = (item: Pick<Item, "row" | "state">) => items.set(branch.branch, { branch, ...item });
		if (session === null) {
			// It has no session whose row says who may see it, so its starter's does.
			if (!isFinished(state) && rows.has(branch.startedBy))
				add({ row: undefined, state: state === "failed" ? "stuck" : "starting" });
		} else if (each !== undefined) {
			if (!pins?.has(session)) add({ row: each, state: stateOf(each, asking, testing, now, branch) });
		} else if (isFinished(state) && there?.has(session))
			add({ row: undefined, state: state === "landed" ? "landed" : "concluded" });
	}
	const atWork = [...items.values()].filter(({ branch }) => !isFinished(branch.state));
	// What the lander has stands below its row, in the order it lands. One on this person's yes stays with those that need them.
	const isHanded = ({ state }: Item) => lander !== undefined && HANDED.has(state);
	const handed = atWork.filter(isHanded).sort((a, b) => a.branch.place - b.branch.place);
	const flying = byNeed(atWork.filter((item) => !isHanded(item)));
	const ended = (state: "landed" | "closed") =>
		[...items.values()]
			.filter(({ branch }) => branch.state === state)
			.sort((a, b) => endedAt(b) - endedAt(a))
			.map(({ branch }) => branch.branch);
	const taken = new Set<WorkspaceId | null>([ultimate, ...branches.map(({ session }) => session)]);
	// `ultimate.branches` names a branch's session like this until the branch knows it (its starting.ts).
	const unnamed = new Set(branches.flatMap(({ session, branch }) => (session === null ? `Branch ${branch}` : [])));
	const others = new Map(
		[...rows.values()].flatMap(({ workspace, name }) => {
			const each = taken.has(workspace) || unnamed.has(name) ? undefined : shownRow(workspace);
			return each === undefined ? [] : [[workspace, each] as const];
		}),
	);

	// Their chats stand below them, everybody else's sessions below @ultimate.
	const chatsOf = new Map(
		specialists.map(({ id, chats }) => {
			const own = [...others.keys()].filter((session) => chats.some((chat) => chat === session));
			return [id, own] as const;
		}),
	);
	const chats = new Set([...chatsOf.values()].flat());

	const { at, others: hasOthers } = useElsewhere(row.workspace);
	// Only with another machine is there anything to ask.
	const alone = useMachinesOf(hasOthers ? [...(standing ? [standing] : []), ...others.values()] : NOBODY);
	const machines = useMemo(
		() => ({
			at: (id: string) => {
				const machine = at(id);
				return machine && { ...machine, away: branches.some((each) => each.machineId === id && isAway(each)) };
			},
			others: hasOthers,
			of: new Map([
				...alone,
				...branches.map(({ session, machineId }) => [session as WorkspaceId, machineId] as const),
			]),
		}),
		[at, hasOthers, alone, branches],
	);
	/** Those work of this project runs on now, helpers' own aside, which only an open project asks for. */
	const used = new Map<string, Elsewhere>();
	for (const id of [...atWork.map(({ branch }) => branch.machineId), ...alone.values()]) {
		const machine = machines.at(id);
		if (machine !== undefined) used.set(id, machine);
	}
	const runsOn = [...used].sort(([, a], [, b]) => a.name.localeCompare(b.name));

	// Oldest first, so that a new tab comes last. A pinned one has its tab, too.
	const tabs = branches.toReversed().flatMap((branch): Tab[] => {
		const { session, title, topic, hue, cleanup } = branch;
		const each = session === null ? undefined : rows.get(session);
		const kept = isFinished(branch.state);
		if (session === null || each === undefined || (kept && cleanup.state !== "kept")) return [];
		return [
			{
				session,
				title: each.name || title,
				topic,
				hue,
				kept,
				state: stateOf(each, asking, testing, now, branch),
				forYou: forYouIn(unreads, [session]),
			},
		];
	});
	const lead = ultimate === null ? undefined : rows.get(ultimate);
	useTellTabs(
		row.workspace,
		ultimate === null || lead === undefined
			? undefined
			: {
					ultimate,
					project: { name: row.name },
					state: stateOf(lead, asking, testing, now),
					forYou: forYouIn(unreads, [ultimate]),
					tabs,
				},
	);

	const subagents = useSubagents(open ? workers : NOBODY);
	const handedOver = new Set<WorkspaceId | null>(
		atWork.flatMap(({ branch }) => (["submitted", "landing"].includes(branch.state) ? [branch.session] : [])),
	);
	const helpers = new Map(
		workers.flatMap(({ workspace }) => {
			const found = helpersOf(subagents.of.get(workspace) ?? [], handedOver.has(workspace), now);
			return found.length === 0 ? [] : [[workspace, found] as const];
		}),
	);
	const counts = new Map([...helpers].map(([session, found]) => [session, found.length]));
	const inState = (each: State) => flying.filter(({ state }) => state === each).length;
	const stuck = inState("stuck");
	// Folded, nothing else says that @ultimate or a person's own session is stuck.
	const hidden =
		stuck +
		[...(standing ? [standing] : []), ...others.values()].filter(
			(each) => stateOf(each, asking, testing, now) === "stuck",
		).length;
	const { shown } = useStill(
		{
			flying: flying.map(({ branch }) => branch.branch),
			handed: handed.map(({ branch }) => branch.branch),
			landed: ended("landed"),
			concluded: ended("closed"),
			others: [...others.keys()].filter((session) => !chats.has(session)),
			chatsOf,
			helpers,
			folded: foldedOf(counts, narrow ? PHONE_ROWS : ROWS),
		},
		// Folded, it asks for no helpers.
		open && level !== undefined && there !== undefined && !subagents.loading,
	);
	// Only whether the line is there waits; its number is that of now.
	const { shown: hasStuck } = useStill(hidden > 0);
	const seen = [...rows.keys()].flatMap((session) => shownRow(session) ?? []);
	// Folded, what is new to read in the rest counts here; @ultimate's news always does, as its line below the name has no dot.
	const rest = open
		? NOTHING_FOR_YOU
		: forYouIn(
				unreads,
				seen.flatMap(({ workspace }) => (workspace === ultimate ? [] : [workspace])),
			);
	// Who works or waits for this person: @ultimate first and the lander last, both at rest too; between them its
	// coordinators from the oldest, so none moves when another rests, then anybody else. Its specialists, oldest first too.
	const atWorkAt = (
		session: string,
		who: AtWork["who"],
		working: boolean,
		{ hue = null, more = 0, always = false }: { hue?: AtWork["hue"]; more?: number; always?: boolean } = {},
	): AtWork[] => {
		const waits = (unreads.get(session as WorkspaceId)?.waits ?? 0) + more;
		return working || waits > 0 || always ? [{ session, who, hue, working, waits }] : [];
	};
	const atWorkNow: AtWork[] = [
		...(lead === undefined
			? []
			: atWorkAt(lead.workspace, "ultimate", isAtWork(stateOf(lead, asking, testing, now), lead), {
					more: goalWaits(project, you),
					always: true,
				})),
		...branches.toReversed().flatMap(({ branch }) => {
			const item = items.get(branch);
			if (item === undefined || isFinished(item.branch.state)) return [];
			const session = item.row?.workspace ?? `branch ${branch}`;
			return atWorkAt(session, "branch", isAtWork(item.state, item.row), { hue: item.branch.hue });
		}),
		// One square per specialist. Chats come newest first; session ids grow with time.
		...specialists
			.toSorted((a, b) => (a.chats.at(-1) ?? "").localeCompare(b.chats.at(-1) ?? ""))
			.flatMap(({ id }) => {
				const own = (chatsOf.get(id) ?? []).flatMap((session) => others.get(session) ?? []);
				const working = own.some((each) => isAtWork(stateOf(each, asking, testing, now), each));
				const more = own.reduce((sum, { workspace }) => sum + (unreads.get(workspace)?.waits ?? 0), 0);
				return atWorkAt(`specialist ${id}`, "specialist", working, { hue: SPECIALIST_HUE, more });
			}),
		...[...others.values()].flatMap((each) =>
			chats.has(each.workspace)
				? []
				: atWorkAt(each.workspace, "other", isAtWork(stateOf(each, asking, testing, now), each)),
		),
		...(lander === undefined
			? []
			: atWorkAt(
					"lander",
					"lander",
					handed.some(({ state }) => state === "landing"),
					{ always: true },
				)),
	];
	// An @ultimate with no word for its state and nothing to ask this person says nothing below the name: the project's age
	// ends the name's line, and its blue dot that. Whether it says nothing waits while rows keep their places.
	const leadState = lead === undefined ? undefined : stateOf(lead, asking, testing, now);
	const { shown: quiet } = useStill(
		lead !== undefined && leadState !== undefined && !leadSays(lead, leadState, asking),
	);
	const leadForYou = lead === undefined ? undefined : unreads.get(lead.workspace);
	const leadNew = leadState !== undefined && isUnread(leadState, leadForYou);
	// Why its news is marked takes the place of the line below the name.
	const marked = useReasons(lead) !== "";
	// It rests since the last of its sessions did.
	const restsSince = Math.max(
		0,
		...seen.map(({ presence }) => (presence.kind === "present" ? presence.touchedAt : 0)),
	);
	useTellGroup(row.workspace, {
		working: atWorkNow.some(({ working }) => working),
		waits: atWorkNow.reduce((sum, { waits }) => sum + waits, 0),
		news:
			leadNew ||
			forYouIn(
				unreads,
				seen.map(({ workspace }) => workspace),
			).news > 0,
	});
	const head = {
		forYou: { waits: 0, news: rest.news + (leadNew ? (leadForYou?.news ?? 0) : 0) },
		fresh: leadNew,
		atWork: atWorkNow,
		age: quiet && restsSince > 0 ? <TimeAgo at={restsSince as EpochMs} className={styles.age} /> : null,
		add: quiet && open ? <NewSession className={tree.inHead} model={model} project={row.workspace} /> : null,
		look,
		here,
	};
	// The places are those of `shown`, the words those of now; whoever is gone from the reader's sight is gone here too.
	const itemsOf = (branches: readonly BranchId[]) => branches.flatMap((branch) => items.get(branch) ?? []);
	const helpersAt = (each: WorkspaceRow) => {
		const session = each.workspace;
		const rows = shown.helpers.get(session);
		return rows === undefined ? null : (
			<Helpers
				crowd={shown.folded.has(session)}
				rows={rows}
				current={subagents.of.get(session) ?? []}
				now={now}
				of={each}
			/>
		);
	};
	const line = itemsOf(shown.flying);
	// Not at the sidebar's least detail; the global Ultimate's are.
	const sessions = model.thingsShown === "none" ? [] : shown.others.flatMap((session) => others.get(session) ?? []);
	const landing = itemsOf(shown.handed);
	const landed = itemsOf(shown.landed);
	const concluded = itemsOf(shown.concluded);
	const group = (name: string) => `${row.workspace}:${name}`;
	const bare =
		lander === undefined &&
		sessions.length + line.length + landed.length + concluded.length === 0 &&
		(standing === undefined || !shown.helpers.has(standing.workspace));

	const standingModel = useStandingModel(rowModel, row.workspace, memory, "memory");
	const headModel = useHeadModel(rowModel, standingModel, row, lead, open, turn);
	const branchRows = (items: readonly Item[]) =>
		items.map((item) => (
			<li className={tree.branch} key={item.branch.branch}>
				<Coordinator item={item} model={rowModel} />
				{item.row === undefined ? null : helpersAt(item.row)}
			</li>
		));
	const things = useProjectThings(model, row, standing?.name, goal, false);
	const apps = useProjectThings(model, row, standing?.name, goal, true);
	const listing = apps.things(row.workspace, row.path, listed, grouping);
	const appRows = listing.kind === "ready" ? listing.content : [];
	// Not before their order is known, or they would jump into it.
	const hasApps = appRows.length > 0 && orders !== undefined;
	const none = model.thingsShown === "none";
	return (
		<AskingNow value={asking}>
			<MachinesNow value={machines}>
				{ultimate === null ? null : <Gone branches={branches} place={row.workspace} ultimate={ultimate} />}
				<section
					className={styles.project}
					data-ultimate-here={here ? "" : undefined}
					data-ultimate-project={row.workspace}
					hidden={shut}
				>
					<div
						className={styles.projectRow}
						data-ultimate-project-head=""
						data-ultimate-lead={lead === undefined || (quiet && !marked) ? undefined : ""}
						data-ultimate-tree={open && !bare ? "" : undefined}
						style={{ "--hue": look.hue } as CSSProperties}
						title={
							[atWorkInWords(atWorkNow), inWords(head.forYou, leadNew ? "unread" : undefined)]
								.filter(Boolean)
								.join(", ") || undefined
						}
					>
						<HeadNow value={head}>
							<RailRowView model={headModel} row={row} />
						</HeadNow>
						{lead === undefined || quiet ? null : (
							<Lead row={lead} works={atWorkNow.some(({ working }) => working)}>
								{open ? <NewSession className={tree.inLead} model={model} project={row.workspace} /> : null}
							</Lead>
						)}
						{runsOn.length > 0 || (open ? stuck > 0 : hasStuck) ? (
							<div className={open ? styles.under : `${styles.under} ${tree.foldedLine}`}>
								<Stuck count={open ? stuck : hasStuck ? hidden : 0} />
								{runsOn.map(([id, machine]) => (
									<OnMachine key={id} machine={machine} whole={!open && runsOn.length === 1} />
								))}
							</div>
						) : null}
						<Reasons row={lead} />
					</div>
					{fold === "folded" ? null : level === undefined ? (
						answer.kind === "failed" ? (
							<ErrorLine text={answer.error} />
						) : answer.kind === "unavailable" ? (
							<ErrorLine text={answer.why ?? t("notAvailable")} />
						) : null
					) : (
						<div className={styles.rows} data-ultimate-closing={open ? undefined : ""} inert={!open}>
							<div className={tree.tree} data-bare={bare ? "" : undefined}>
								{standing === undefined ? null : helpersAt(standing)}
								{sessions.length === 0 ? null : (
									<div className={`${tree.rows} ${tree.loose}`}>
										{sessions.map((each) => (
											<OneLine key={each.workspace} model={rowModel} row={each} />
										))}
									</div>
								)}
								{line.length === 0 ? null : (
									<ul aria-label={t("line")} className={tree.line}>
										{branchRows(line)}
									</ul>
								)}
								{lander === undefined ? null : (
									<div>
										<Lander background={background} handed={handed} model={rowModel} row={lander} />
										{landing.length === 0 ? null : (
											<ul aria-label={t("handed")} className={tree.line}>
												{branchRows(landing)}
											</ul>
										)}
									</div>
								)}
								<Ended items={landed} model={rowModel} part={group("landed")} title={t("landedTitle")} />
								<Ended
									items={concluded}
									model={rowModel}
									part={group("concluded")}
									title={t("concludedTitle")}
								/>
							</div>
							{hasApps ? <Apps apps={appRows} model={apps} orders={orders} project={row.workspace} /> : null}
							{specialistsThing === undefined
								? null
								: specialists.map((each) => {
										const rows = (shown.chatsOf.get(each.id) ?? []).flatMap(
											(session) => others.get(session) ?? [],
										);
										// Of one whose file is gone nothing is left to do but its chats.
										return each.gone && rows.length === 0 ? null : (
											<SpecialistBlock
												key={each.id}
												model={rowModel}
												of={each}
												project={row.workspace}
												rows={rows}
												thing={specialistsThing}
											/>
										);
									})}
							{Places === undefined || (none && level.places.length === 0) ? null : (
								<div className={styles.tree}>
									<Places model={things} root={row.workspace} />
								</div>
							)}
							{ultimate === null ? null : <Links part={group("links")} ultimate={ultimate} />}
							{github && <Repo {...github} />}
						</div>
					)}
				</section>
			</MachinesNow>
		</AskingNow>
	);
});
/** `row` with its name as words: agents write Markdown into names, and a row shows them as they are. */
const plainly = (row: WorkspaceRow): WorkspaceRow => {
	const name = unmarked(row.name);
	return name === "" || name === row.name ? row : { ...row, name };
};
const NOBODY: readonly WorkspaceRow[] = [];
const HANDED: ReadonlySet<State> = new Set(["submitted", "waiting", "landing"]);

/**
 * Whether a kind comes from a plugin of the project's own: one neither Pi Roam's (`pi`, `earendil`) nor Ultimate's. A
 * kind's plugin is its name before the last dot (`poe2.radar.radar`), the first part of that its maker's.
 */
const isProjects = (kind: KindName) => !BUILT_IN.has(kind.slice(0, kind.indexOf(".")));
const BUILT_IN: ReadonlySet<string> = new Set(["pi", "earendil", "ultimate"]);

/**
 * The built-in tree again for the project's own places and things: without its sessions, which stand above, with the
 * goal's mark and our names in the page's language. With `apps`, the content of the project's own plugins alone, at
 * every detail; without, everything else.
 */
function useProjectThings(
	model: RailModel,
	row: WorkspaceRow,
	repeated: string | undefined,
	goal: Ours["goal"],
	apps: boolean,
): RailModel {
	const nameOf = useOwnNames();
	return useMemo<RailModel>(() => {
		// The same row again for the same one: Pi Roam draws a line anew for a new row.
		const known = new WeakMap<ThingRow, ThingRow>();
		const named = (each: ThingRow) => {
			const name = nameOf(each.thingKind, each.name);
			if (name === each.name) return each;
			const made = known.get(each) ?? { ...each, name };
			known.set(each, made);
			return made;
		};
		return {
			...model,
			root: row.workspace,
			rootPath: row.path,
			...(apps && { thingsShown: "content" as const }),
			level: (held) => {
				const each = model.level(held);
				if (each.workspace !== row.workspace) return each;
				return apps ? { ...each, sessions: [], places: [] } : { ...each, sessions: [] };
			},
			look: (each) => {
				const look = model.look(each);
				const isGoals =
					each.kind === "thing" && each.thingKind === GoalsKind.name && each.workspace === row.workspace;
				return isGoals && goal !== "nobody" ? { ...look, line: GOAL_LINES[goal] } : look;
			},
			things: (workspace, path, listed, grouping) => {
				const things = model.things(workspace, path, listed, grouping);
				if (workspace !== row.workspace || things.kind !== "ready") return things;
				// The repository's row, which is the lander's above, the specialists', who have theirs, and the memory's, where it only repeats @ultimate's: a
				// project from before the memory had its own name.
				const repeats = (each: (typeof things.content)[number]) =>
					each.thingKind === RepositoryKind.name ||
					each.thingKind === SpecialistsKind.name ||
					(each.thingKind === StandingKind.name && each.name === repeated);
				const content = things.content
					.filter((each) => !repeats(each) && isProjects(each.thingKind) === apps)
					.map(named);
				return apps
					? { ...things, content, here: [], above: [], aboveCount: 0, hidden: [] }
					: { ...things, content };
			},
		};
	}, [model, row, repeated, goal, nameOf, apps]);
}

/**
 * `model` for a project's row: folded as the sidebar has it. With an @ultimate, the row is its too: its name opens it, it is
 * selected while that is open, and its menu has @ultimate's own items (`standing`'s), and its settings, besides the project's.
 * Without one, it opens the start screen as Pi Roam has it.
 */
function useHeadModel(
	model: RailModel,
	standing: RailModel,
	project: WorkspaceRow,
	lead: WorkspaceRow | undefined,
	open: boolean,
	turn: (project: WorkspaceId) => void,
): RailModel {
	const { menus } = model;
	// The project's menu reads its own facts and its parent's; @ultimate's its own and the project's.
	const above = menus.source.useFacts(menus.levelsOf(project).parent);
	return useMemo(() => {
		const isHead = (row: RailRow) =>
			lead !== undefined && row.kind === "workspace" && row.workspace === project.workspace;
		const state = {
			...model.state,
			useOpening: () => (open ? "person" : "folded"),
			// Pi Roam's row calls it at its top, as the hook it is. It calls both hooks every time, with @ultimate or
			// without: one that comes or goes while the row stands would change the row's hooks, and React throws.
			useSelected: (row: RailRow) => {
				// biome-ignore lint/correctness/useHookAtTopLevel: in the model's own hook, see above.
				const self = model.state.useSelected(row);
				// biome-ignore lint/correctness/useHookAtTopLevel: in the model's own hook, see above.
				const its = model.state.useSelected(lead ?? row);
				return self || (isHead(row) && its);
			},
		} as const;
		if (lead === undefined) return { ...model, state, toggle: turn };
		return {
			...model,
			state,
			toggle: turn,
			linkOf: (row) => model.linkOf(isHead(row) ? lead : row),
			press: (row, preHold) => model.press(isHead(row) ? lead : row, preHold),
			menus: {
				...menus,
				levelsOf: (row) =>
					isHead(row)
						? { own: lead.workspace, parent: project.workspace, sessions: undefined }
						: menus.levelsOf(row),
				menu: (row, levels) => {
					if (!isHead(row)) return menus.menu(row, levels);
					const own = menus.menu(row, { ...levels, own: levels.parent, parent: above });
					const its = standing.menus.menu(lead, levels);
					if (own.kind !== "ready") return own;
					if (its.kind !== "ready") return its.kind === "loading" ? its : own;
					// Pi Roam's own items for a session would act on @ultimate where one expects the project: only its settings stay.
					const ours = its.items.filter(({ id }) => !id.startsWith(PI_ROAMS));
					const settings = its.items.flatMap((item) =>
						item.id === SETTINGS ? [{ ...item, title: messages.message("ultimateSettings") }] : [],
					);
					return { ...own, items: [...ours, ...own.items, ...settings] };
				},
			},
		};
	}, [model, standing, menus, above, project, lead, open, turn]);
}
/** Pi Roam's own menu items, and its Settings. */
const PI_ROAMS = "pi.coding.";
const SETTINGS = "pi.coding.settings";

/** The end of the Goals row while the goal waits: for this person as anything else that does, as a number. */
const GOAL_LINES = {
	you: () => (
		<span className={tree.end} data-ultimate-goal="waits">
			<Count of={1} />
		</span>
	),
	others: () => (
		<span className={tree.end} data-ultimate-goal="asked">
			<Word state="asked" />
		</span>
	),
};

/**
 * The global Ultimate, above the projects: @ultimate's row, with no project around it, the sessions started outside
 * projects on a line from its tile, and its memory below them.
 */
export function GlobalRow({
	global,
	model,
	places,
	Places,
}: {
	readonly global: Global;
	readonly model: RailModel;
	/** The sidebar's model for places and things, and Pi Roam's tree that draws them. */
	readonly places: RailModel;
	readonly Places: CodingRailSection["component"] | undefined;
}) {
	const { row, pi, memory, automations } = global;
	const { you } = useContext(AskingNow);
	const all = useAsked(
		useMemo(() => [row], [row]),
		you,
	);
	const asking = useMemo<Asking>(() => ({ you, all }), [you, all]);
	const state = stateOf(row, asking, useContext(TestingNow), useContext(MinuteNow));
	const forYou = forYouIn(useContext(UnreadOf), [row.workspace]);
	useTellTabs(pi, { ultimate: sessionOf(row.workspace), state, forYou, tabs: [] });
	const memoryModel = useGlobalMemory(places, pi, memory);
	const standingModel = useStandingModel(model, pi, memory, "globalMemory", automations);
	const level = places.source.useLevel(places.root, places.rootPath);
	const pins = useShownPins();
	// At every detail, unlike a project's sessions: one-off questions beside its long chat (its memory still waits for more).
	const loose =
		level.kind !== "ready"
			? []
			: places
					.level(level.value)
					.sessions.filter(
						(each): each is WorkspaceRow =>
							each.kind === "workspace" && each.workspace !== row.workspace && !pins?.has(each.workspace),
					)
					.map(plainly);
	return (
		<AskingNow value={asking}>
			<div className={styles.global} data-ultimate-global={row.workspace}>
				<Standing
					add={<NewSession className={tree.inHead} everyDetail model={places} project={pi} />}
					model={standingModel}
					row={row}
				/>
				{loose.length === 0 ? null : (
					<div className={`${tree.rows} ${tree.chats} ${tree.loose}`}>
						{loose.map((each) => (
							<OneLine key={each.workspace} model={model} row={each} />
						))}
					</div>
				)}
				{/* As Project memory: not while the sidebar shows no things. */}
				{Places === undefined || memory === undefined || places.thingsShown === "none" ? null : (
					<div className={styles.tree}>
						<Places model={memoryModel} root={pi} />
					</div>
				)}
			</div>
		</AskingNow>
	);
}

/** The built-in tree again for Global with nothing but the global memory, under its name in the page's language. */
function useGlobalMemory(model: RailModel, pi: WorkspaceId, memory: Global["memory"]): RailModel {
	const nameOf = useOwnNames();
	return useMemo<RailModel>(() => {
		const known = new WeakMap<ThingRow, ThingRow>();
		const named = (each: ThingRow) => {
			const name = nameOf(each.thingKind, each.name);
			if (name === each.name) return each;
			const made = known.get(each) ?? { ...each, name };
			known.set(each, made);
			return made;
		};
		return {
			...model,
			level: (held) => {
				const each = model.level(held);
				return each.workspace === pi ? { ...each, sessions: [], places: [] } : each;
			},
			things: (workspace, path, listed, grouping) => {
				const things = model.things(workspace, path, listed, grouping);
				if (workspace !== pi || things.kind !== "ready") return things;
				const content = things.content.filter(({ thing }) => thing === memory).map(named);
				return { ...things, content, here: [], above: [], aboveCount: 0, hidden: [] };
			},
		};
	}, [model, pi, memory, nameOf]);
}
