// The sidebar over Pi Roam's own model. A project with @ultimate is a block of ours (tree.tsx). Pi Roam draws every
// session's row (`RailRowView`: link, menu, rename, drag, selection) with our mark at its start, and we add the line below
// it (rail.module.css makes both one row). Its Pinned and Places sections draw the rest, Places without what is drawn here.
import { Button, Heading, IconButton, Stack } from "@earendil-works/elanor-react";
import type { Context, SessionId, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	AddIcon,
	AddThing,
	CheckIcon,
	LayersIcon,
	MoreHorizIcon,
	useMessages,
	useMessageText,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import type { CodingRailSection, RailModel, RailRow } from "@earendil-works/pi-roam/v1/web/coding";
import { markOf } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSetUpMade } from "../setup/contract.web.ts";
import { useNow } from "../shared/now.ts";
import { useReadChat } from "../unread/contract.web.ts";
import { useLeastDetailFirst } from "./detail.ts";
import { even } from "./even.tsx";
import { startSession } from "./groups.tsx";
import { useHomeLink } from "./home-link.ts";
import {
	AskingNow,
	HeadEnd,
	HeadSign,
	KnownOf,
	knownOf,
	Mark,
	MinuteNow,
	NewsEnd,
	shortOf,
	TestingNow,
	UnreadEnd,
	UnreadOf,
} from "./marks.tsx";
import { messages } from "./messages.ts";
import { useOrder } from "./on-top.ts";
import { GroupBlock, GroupSheet, GroupsError, useGroupDrag, useGroupSheet, useGroups } from "./project-groups.tsx";
import { LastUltimate, type Ours, useGlobal, useOurs, type WorkspaceRow } from "./projects.ts";
import styles from "./rail.module.css";
import { MARK_READ } from "./rows.tsx";
import {
	type Asking,
	type ForYou,
	forYouIn,
	goalWaits,
	NOTHING_FOR_YOU,
	type Unreads,
	useInbox,
	useTesting,
	useUnreads,
} from "./states.ts";
import { Still, useBusyHands } from "./still.ts";
import { InInboxNow, Total } from "./tabs-now.ts";
import { GlobalRow, ProjectBlock } from "./tree.tsx";

/** Pi Roam's section with every place. Were it renamed, it still draws, with our projects a second time. */
const PLACES = "pi.coding.places";

export function UltimateRail({ model }: { readonly model: RailModel }) {
	const { t } = useMessages(messages);
	const text = useMessageText();
	const nav = useRef<HTMLElement>(null);
	useLeastDetailFirst(model);
	const { ours, activity, loading } = useOurs(model);
	const { ids: order, here, foldOf, turn } = useOrder(activity, nav);
	const global = useGlobal(model);
	const { needs: you, notes, alone, all } = useInbox();
	const asking = useMemo<Asking>(() => ({ you, all: new Set(you.keys()) }), [you]);
	const unreads = useUnreads(you, notes);
	const inRows = forYouIn(
		unreads,
		unreads.keys(),
		ours.reduce((sum, project) => sum + goalWaits(project, you), 0),
	);
	useTotal({ waits: inRows.waits + alone.waits, news: inRows.news + alone.news });
	useInboxMark(all);
	const testing = useTesting();
	const minute = useNow();
	const known = useMemo(() => knownOf(ours, global), [ours, global]);
	const readChat = useReadChat();
	const [, openGroupSheet] = useGroupSheet();
	const ourIds = useMemo(() => new Set(ours.map(({ row }) => row.workspace)), [ours]);
	const readable = useMemo(
		() => reading(model, unreads, readChat, ourIds, openGroupSheet),
		[model, unreads, readChat, ourIds, openGroupSheet],
	);
	const marked = useMemo(() => marking(readable), [readable]);
	const own = useMemo(() => owned(marked), [marked]);
	const drawn = useMemo(
		() => new Set([...ours.map(({ row }) => row.workspace), ...(global === undefined ? [] : [global.row.workspace])]),
		[ours, global],
	);
	const rest = useMemo(
		() => without(marked, drawn, global?.pi, [global?.memory, global?.automations]),
		[marked, drawn, global],
	);
	const still = useBusyHands(nav);
	useHomeLink(nav);
	const places = model.sections.find(({ part }) => part === PLACES);
	const groups = useGroups();
	// While a project of a group is dragged, "Projects" shows to drop it there, out of its group.
	const outward = useGroupDrag(nav, groups, t("newGroupName"));
	const block = (project: Ours, Places?: CodingRailSection["component"], shut?: boolean) => (
		<ProjectBlock
			fold={foldOf(project.row.workspace)}
			here={project.row.workspace === here}
			key={project.row.workspace}
			model={marked}
			own={own}
			Places={Places}
			project={project}
			shut={shut}
			turn={turn}
		/>
	);
	const blocks = (Places?: CodingRailSection["component"]) => {
		if (order === undefined) return undefined;
		const all = placed(ours, order);
		// A project stands in the first group that names it; a group with none this person sees takes no room.
		const groupOf = new Map<WorkspaceId, string>();
		for (const { id, projects } of groups.groups)
			for (const project of projects) if (!groupOf.has(project)) groupOf.set(project, id);
		const shown = groups.groups.flatMap((group) => {
			const members = all.filter(({ row }) => groupOf.get(row.workspace) === group.id);
			return members.length === 0 ? [] : [{ group, members }];
		});
		const loose = all.filter(({ row }) => !groupOf.has(row.workspace));
		// Where the one above all projects stands over them, a heading parts them from it; beside groups it names the
		// projects of no group, and while one of a group is dragged it is where it leaves its group.
		const titled = all.length > 0 && (global !== undefined || (shown.length > 0 && (loose.length > 0 || outward)));
		return [
			titled ? (
				<h3 className={styles.projectsTitle} data-ultimate-loose="" key="title">
					{t("projects")}
				</h3>
			) : null,
			...loose.map((project) => block(project, Places)),
			...shown.map(({ group, members }) => (
				<GroupBlock
					block={(project, shut) => block(project, Places, shut)}
					group={group}
					groups={groups}
					here={here}
					key={group.id}
					members={members}
				/>
			)),
			<GroupsError groups={groups} key="groups-error" />,
		];
	};
	const draw = ({ part, title, component: Section }: CodingRailSection) => (
		<section
			className={styles.section}
			// Where Pi Roam looks for the next row to focus once one was archived or unpinned.
			data-coding-places={part === PLACES ? model.root : undefined}
			data-coding-section={part}
			key={part}
		>
			{title === undefined ? null : (
				<Heading className={styles.sectionTitle} level={3} size={6}>
					{text(title)}
				</Heading>
			)}
			{part === PLACES ? blocks(Section) : null}
			<Section model={part === PLACES ? rest : marked} root={model.root} />
		</section>
	);
	const search = model.sections
		.filter(({ slot }) => slot === "header")
		.map(({ part, component: Section }) => <Section key={part} model={model} root={model.root} />);
	return (
		<AskingNow value={asking}>
			<UnreadOf value={unreads}>
				<MinuteNow value={minute}>
					<TestingNow value={testing}>
						<KnownOf value={known}>
							<Still value={still}>
								{ours.map(({ row, ultimate }) =>
									ultimate === null ? null : (
										<Remember key={ultimate} model={model} row={row} session={ultimate} />
									),
								)}
								{global === undefined ? null : (
									<Remember model={model} row={global.row} session={global.row.workspace as SessionId} />
								)}
								<nav
									aria-label={t("rail")}
									className={styles.rail}
									data-coding-rail={model.root}
									data-ultimate-rail=""
									ref={nav}
								>
									{ours.length > 0 || loading ? (
										<div className={styles.header}>
											<div className={styles.top}>
												<div className={styles.search}>{search}</div>
												<NewThing model={model} />
											</div>
										</div>
									) : (
										// Nobody's @ultimate to start with, and no heading for a small +.
										<Stack align="stretch" className={styles.header}>
											<NewRow model={model} />
											{search}
										</Stack>
									)}
									{global === undefined ? null : (
										<GlobalRow global={global} model={own} places={marked} Places={places?.component} />
									)}
									{model.sections.filter(({ slot }) => slot === "body").map(draw)}
									{places === undefined ? blocks() : null}
								</nav>
								<GroupSheet groups={groups} ours={ours} />
							</Still>
						</KnownOf>
					</TestingNow>
				</MinuteNow>
			</UnreadOf>
		</AskingNow>
	);
}

/** `ours` as `order` has them; one made meanwhile comes last. */
const placed = (ours: readonly Ours[], order: readonly WorkspaceId[]) =>
	[...order, ...ours.map(({ row }) => row.workspace).filter((project) => !order.includes(project))].flatMap(
		(project) => ours.find(({ row }) => row.workspace === project) ?? [],
	);

/** Puts what there is anywhere on the button that opens the sidebar on a phone (rail.module.css): Pi Roam's own. */
function useTotal({ waits, news }: ForYou): void {
	const [, tell] = usePageSlot(Total);
	useEffect(() => {
		tell({ waits, news });
		return () => tell(NOTHING_FOR_YOU);
	}, [waits, news, tell]);
	useEffect(() => {
		if (waits === 0) return;
		const { style } = document.documentElement;
		style.setProperty("--ultimate-count", JSON.stringify(shortOf(waits)));
		return () => void style.removeProperty("--ultimate-count");
	}, [waits]);
	const hasNews = news > 0;
	useEffect(() => {
		document.documentElement.toggleAttribute("data-ultimate-has-news", hasNews);
		return () => document.documentElement.removeAttribute("data-ultimate-has-news");
	}, [hasNews]);
}

/** Has Pi Roam's Inbox and the way to it count what waits and mark what is only to read (inbox.css). It knows one number for both. */
function useInboxMark({ waits, news }: ForYou): void {
	const [, tell] = usePageSlot(InInboxNow);
	useEffect(() => {
		tell({ waits, news });
		return () => tell(undefined);
	}, [waits, news, tell]);
	useEffect(() => {
		if (waits + news === 0) return;
		const root = document.documentElement;
		root.setAttribute("data-ultimate-inbox", waits === 0 ? "news" : news === 0 ? "waits" : "both");
		root.style.setProperty("--ultimate-inbox", JSON.stringify(shortOf(waits)));
		return () => {
			root.removeAttribute("data-ultimate-inbox");
			root.style.removeProperty("--ultimate-inbox");
		};
	}, [waits, news]);
}

type RememberProps = { readonly model: RailModel; readonly row: WorkspaceRow; readonly session: SessionId };

/** Keeps `session`, a project's @ultimate, as the one used last while the main area shows it. */
function Remember({ model, row, session }: RememberProps) {
	const shown = model.state.useSelected({ ...row, workspace: session });
	const [, setLast] = usePageSlot(LastUltimate);
	useEffect(() => {
		if (shown) setLast(session);
	}, [shown, session, setLast]);
	return null;
}

/** Pi Roam's sheet for everything one can make. */
function AddSheet({ model, onClose }: { readonly model: RailModel; readonly onClose: () => void }) {
	const setUp = useSetUpMade();
	return (
		<AddThing
			instead={new Map([[SessionWorkspace.name, startSession]])}
			onAdded={(added) => {
				void setUp(added);
				onClose();
			}}
			onClose={onClose}
			opens
			workspace={model.root}
		/>
	);
}

/** The + beside Search. A session is made with the one beside a project's sessions. */
function NewThing({ model }: { readonly model: RailModel }) {
	const { t } = useMessages(messages);
	const [adding, setAdding] = useState(false);
	const facts = model.source.useFacts(model.root);
	if (facts.kind !== "ready" || !model.offersAny(facts.value)) return null;
	return (
		<>
			<IconButton
				aria-label={t("newAny")}
				className={styles.add}
				data-coding-new-more=""
				density="compact"
				hierarchy="tertiary"
				onClick={() => setAdding(true)}
			>
				<AddIcon />
			</IconButton>
			{adding ? <AddSheet model={model} onClose={() => setAdding(false)} /> : null}
		</>
	);
}

/** "+ New", which a replaced rail has to bring itself: a session's start screen, and Pi Roam's add sheet behind ⋯. */
function NewRow({ model }: { readonly model: RailModel }) {
	const { t } = useMessages(messages);
	const [adding, setAdding] = useState(false);
	const facts = model.source.useFacts(model.root);
	if (facts.kind !== "ready" || !model.offersAny(facts.value)) return null;
	const starts = facts.value.makes.includes(SessionWorkspace.name);
	return (
		<div className={styles.top}>
			<Button
				data-coding-new=""
				hierarchy="tertiary"
				iconStart={<AddIcon />}
				onClick={() => (starts ? startSession(model.root) : setAdding(true))}
			>
				{t(starts ? "newSession" : "new")}
			</Button>
			<IconButton
				aria-label={t("other")}
				className={styles.add}
				density="compact"
				hierarchy="tertiary"
				onClick={() => setAdding(true)}
			>
				<MoreHorizIcon />
			</IconButton>
			{adding ? <AddSheet model={model} onClose={() => setAdding(false)} /> : null}
		</div>
	);
}

const MARK = { kind: "row", component: Mark } as const;
/** Pi Roam's Rename, which "Group…" follows, and our item. */
const RENAME = "pi.coding.rename";
const GROUP = "ultimate.shell.group";
const SIGN = { kind: "row", component: HeadSign } as const;

const isSession = (row: RailRow) =>
	row.kind === "workspace" && row.presence.kind === "present" && row.workspaceKind === SessionWorkspace.name;

type Line = ReturnType<RailModel["look"]>["line"];
/** One component per line of Pi Roam's, as a new one would be drawn anew. */
const lines = new Map<Line, NonNullable<Line>>();
/** The end of a session's row as Pi Roam has it, with how much is unread there. */
function withUnread(Line: Line): NonNullable<Line> {
	const known = lines.get(Line);
	if (known !== undefined) return known;
	const Both: NonNullable<Line> = ({ row }) => (
		<span className={styles.lineEnd}>
			<NewsEnd row={row} />
			{Line === undefined ? null : <Line row={row} />}
			<UnreadEnd row={row} />
		</span>
	);
	lines.set(Line, Both);
	return Both;
}

/**
 * `model` whose sessions with something new for this person, a blue dot, have "Mark as read" first in their menu, and
 * whose projects with an @ultimate have "Group…" after Rename.
 */
function reading(
	model: RailModel,
	unreads: Unreads,
	read: ReturnType<typeof useReadChat>,
	ours: ReadonlySet<WorkspaceId>,
	group: (project: WorkspaceId) => void,
): RailModel {
	const { menus } = model;
	return {
		...model,
		menus: {
			...menus,
			menu: (row, levels) => {
				const menu = menus.menu(row, levels);
				if (menu.kind !== "ready" || row.kind !== "workspace" || row.presence.kind !== "present") return menu;
				if (ours.has(row.workspace)) {
					const item = {
						id: GROUP,
						title: messages.message("groupItem"),
						icon: LayersIcon,
						danger: false,
						kind: "run",
						// After the menu closed: a sheet opened while the phone's menu is open would close with it.
						run: async () => void setTimeout(() => group(row.workspace)),
					} as const;
					const at = menu.items.findIndex(({ id }) => id === RENAME) + 1;
					return { ...menu, items: menu.items.toSpliced(at, 0, item) };
				}
				const { presence } = row;
				const news = (unreads.get(row.workspace)?.news ?? 0) > 0 || markOf(presence) === "unread";
				if (!isSession(row) || !news) return menu;
				const item = {
					id: MARK_READ,
					title: messages.message("markReadItem"),
					icon: CheckIcon,
					danger: false,
					kind: "run",
					run: (ctx: Context) => read(row.workspace, presence.summary?.answeredAt, ctx),
				} as const;
				return { ...menu, items: [item, ...menu.items] };
			},
		},
	};
}

/** `model` whose sessions start with our mark. With things on, their start is a fold: Pi Roam's mark stays at the end. */
function marking(model: RailModel): RailModel {
	return {
		...model,
		look: (row) => {
			const look = model.look(row);
			if (row.kind === "thing" && look.icon.kind === "kind")
				return { ...look, icon: { kind: "kind", component: even(look.icon.component) } };
			if (!isSession(row)) return look;
			const counted = { ...look, line: withUnread(look.line) };
			return look.lead === "none" ? { ...counted, lead: "icon", icon: MARK, mark: undefined } : counted;
		},
	};
}

/**
 * `model` for the rows of our blocks. A line of ours below each has its age, so Pi Roam's goes, and so does a session's
 * fold: what it opens to is drawn by Pi Roam's tree, not by a row (the session's own Things button has the same).
 */
function owned(model: RailModel): RailModel {
	return {
		...model,
		look: (row) => {
			const look = model.look(row);
			if (isSession(row)) return { ...look, lead: "icon", icon: MARK, mark: undefined, line: UnreadEnd };
			return row.kind === "workspace" ? { ...look, icon: SIGN, line: HeadEnd } : look;
		},
	};
}

/**
 * `model` whose levels leave out the places and sessions in `drawn`, the sessions at `loose`, which hang under the global
 * Ultimate, and the global memory and automations, which its row's menu opens.
 */
function without(
	model: RailModel,
	drawn: ReadonlySet<WorkspaceId>,
	loose: WorkspaceId | undefined,
	opened: readonly (ThingId | undefined)[],
): RailModel {
	const left = opened.filter((thing) => thing !== undefined);
	return {
		...model,
		things: (...asked) => {
			const things = model.things(...asked);
			if (left.length === 0 || things.kind !== "ready") return things;
			return { ...things, content: things.content.filter(({ thing }) => !left.includes(thing)) };
		},
		level: (held) => {
			const level = model.level(held);
			const left = (row: RailRow) => !drawn.has(row.workspace);
			const sessions = level.workspace === loose ? [] : level.sessions.filter(left);
			return { ...level, places: level.places.filter(left), sessions };
		},
	};
}
