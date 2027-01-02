// The tabs over a chat: @ultimate's with the project's name, then its coordinators, then what Pi Roam has there (Files, Changes). A tab of ours is a
// link to that session's own address, so the chat, its rights and its Files are Pi Roam's. We draw the band for that, on a
// phone the strip; Pi Roam's own tabs, + and ⋯ stand in it. The + leaves out what the reader put away in the chat's Shown strip.
import { CopyButton, IconButton, Tabs } from "@earendil-works/elanor-react";
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	ChoiceRow,
	CloseIcon,
	ErrorLine,
	RowList,
	RowSheet,
	useKindIcon,
	useLinks,
	useLocate,
	useMessages,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import { TitleBarItem } from "@earendil-works/pi-roam/v1/web/chrome";
import type { SessionTab, SessionTabs } from "@earendil-works/pi-roam/v1/web/coding";
import { useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import {
	type PaneId,
	PaneTab,
	type PaneTabBarProps,
	PaneTabMenu,
	type PaneTabMenuProps,
	type PaneTabProps,
} from "@earendil-works/pi-roam/v1/web/layout";
import {
	type ComponentType,
	cloneElement,
	isValidElement,
	type MouseEvent,
	type PointerEvent,
	type ReactNode,
	type RefObject,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { Label, TiledLabel, useBranchOf } from "../branches/contract.web.ts";
import { unmarked } from "../shared/first-words.ts";
import { useSpecialistOf } from "../specialists/contract.web.ts";
import { usePutAway } from "../transcript/contract.web.ts";
import { BranchTile, Count, SideTile, SpecialistTile, Tile } from "./marks.tsx";
import { messages } from "./messages.ts";
import { shellPlugin } from "./plugin.ts";
import { type ForYou, NOTHING_FOR_YOU, type State } from "./states.ts";
import styles from "./tabs.module.css";
import { type Named, type Tab, TabsOf, useGoodbyes, useOpened } from "./tabs-now.ts";
import { TABS_ITEM, useTabsInBar } from "./title-bar.tsx";

/** Pi Roam's pane of the chat itself. */
const CHAT = "transcript" as PaneId;
/** The middle mouse button. */
const MIDDLE = 1;

/** A tab that leads to a session. */
type ChatTab = {
	readonly session: SessionId;
	readonly kind: "ultimate" | "coordinator" | "own";
	readonly title: string;
	/** A coordinator's label. */
	readonly label?: Pick<Tab, "topic" | "hue">;
	/** @ultimate's project; none for the one above all. */
	readonly project?: (Named & { readonly workspace: WorkspaceId }) | undefined;
	readonly state: State;
	readonly forYou: ForYou;
};
type Chats = {
	readonly place: WorkspaceId;
	readonly ultimate: SessionId;
	/** The session drawn below. */
	readonly here: SessionId;
	/** The one the address names: while it loads, `here` still shows. */
	readonly shown: SessionId;
	/** @ultimate first. */
	readonly tabs: readonly ChatTab[];
	readonly close: (sessions: readonly SessionId[]) => void;
};

/**
 * The chats beside the one drawn around `element`: `undefined` where there is no @ultimate, and outside the coding app.
 * `name` is that one's own.
 */
function useChats(element: RefObject<HTMLElement | null>): {
	readonly chats?: Chats;
	readonly name?: string;
	/** The session drawn around `element`. */
	readonly here?: SessionId;
} {
	const [here, setHere] = useState<SessionId>();
	useLayoutEffect(() => {
		// Another app may show a session in a pane of its own: that one leads nowhere else.
		const frame = element.current?.closest("[data-coding-app]") && element.current.closest("[data-coding-session]");
		setHere((frame as HTMLElement | null)?.dataset.codingSession as SessionId | undefined);
	}, [element]);
	const at = useLocate(here === undefined ? undefined : { kind: "workspace", workspace: here });
	const path = at.kind === "ready" && at.placement === "workspace" ? at.path : [];
	const place = path.at(-2)?.workspace;
	const [now] = usePageSlot(TabsOf, place ?? "");
	const { has, known, put } = useOpened(place);
	const route = useRoute();
	const links = useLinks();

	const open = now?.tabs.filter((tab) => has(tab) || tab.session === here) ?? [];
	const isCoordinator = now?.tabs.some(({ session }) => session === here) === true;
	const fresh = open.filter(({ session }) => !known(session)).map(({ session }) => session);
	const freshly = fresh.join();
	// biome-ignore lint/correctness/useExhaustiveDependencies: only a new tab is noted, `freshly` is `fresh` by value.
	useEffect(() => {
		if (freshly !== "") put(fresh, true);
	}, [freshly]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: opening one brings its tab back, once: closing it moves away only after.
	useEffect(() => {
		if (here !== undefined && isCoordinator) put([here], true);
	}, [here, isCoordinator]);
	const shown = path.at(-1)?.name;
	const name = shown && unmarked(shown);
	if (here === undefined) return name === undefined ? {} : { name };
	if (now === undefined || place === undefined) return name === undefined ? { here } : { name, here };

	const { ultimate } = now;
	const tabs: ChatTab[] = [
		{
			session: ultimate,
			kind: "ultimate",
			title: "@ultimate",
			project: now.project && { ...now.project, workspace: place },
			state: now.state,
			forYou: now.forYou,
		},
		...open.map(
			({ session, title, state, forYou, topic, hue }): ChatTab => ({
				session,
				kind: "coordinator",
				title,
				state,
				forYou,
				label: { topic, hue },
			}),
		),
	];
	if (!tabs.some(({ session }) => session === here))
		tabs.push({
			session: here,
			kind: "own",
			title: name ?? "",
			state: "idle",
			forYou: NOTHING_FOR_YOU,
		});
	const target = route.kind === "target" || route.kind === "at" ? route.target : undefined;
	const goes = target?.kind === "workspace" ? tabs.find(({ session }) => session === target.workspace) : undefined;
	const chats: Chats = {
		place,
		ultimate,
		here,
		shown: goes?.session ?? here,
		tabs,
		close: (sessions) => {
			put(sessions, false);
			if (sessions.includes(here)) links.replace({ kind: "workspace", workspace: ultimate }, { kind: "default" });
		},
	};
	return name === undefined ? { chats, here } : { chats, name, here };
}

/** What the band and the strip do alike. */
type Pane = PaneTabMenuProps["tabs"][number];
type RowProps = {
	readonly chats: Chats | undefined;
	/** Pi Roam's tabs beside the chat's own, and the one shown of all. */
	readonly others: readonly Pane[];
	readonly shown: string | undefined;
	readonly children: ReactNode;
	readonly onChat: () => void;
	readonly chatMark?: object | undefined;
	readonly onDrag?: ((event: PointerEvent) => void) | undefined;
};

const shownOf = (chats: Chats | undefined, shown: string | undefined) =>
	shown === CHAT && chats !== undefined ? chats.shown : (shown ?? null);

function ChatTabs({ chats, shown, children, onChat, chatMark, onDrag, others }: RowProps) {
	const { t } = useMessages(messages);
	const scroller = useRef<HTMLDivElement>(null);
	const value = shownOf(chats, shown);
	useScroll(scroller, chats?.place, value, (chats?.tabs.length ?? 0) + others.length);
	const tab = (each: ChatTab) => (
		<ChatTabView
			active={each.session === value}
			key={each.session}
			onChat={onChat}
			onClose={each.kind === "coordinator" ? () => chats?.close([each.session]) : undefined}
			tab={each}
			// The chat drawn below can be dragged and is where a tab is dropped beside.
			{...(each.session === chats?.here ? { mark: chatMark, onDrag } : {})}
		/>
	);
	return (
		<Tabs.List aria-label={t("tabs")} className={styles.list}>
			{chats?.tabs.slice(0, 1).map(tab)}
			<div className={styles.scroller} ref={scroller}>
				<div className={styles.row}>
					{chats?.tabs.slice(1).map(tab)}
					{children}
				</div>
			</div>
		</Tabs.List>
	);
}

type ChatTabProps = {
	readonly tab: ChatTab;
	readonly active: boolean;
	readonly onChat: () => void;
	readonly onClose: (() => void) | undefined;
	readonly mark?: object | undefined;
	readonly onDrag?: ((event: PointerEvent) => void) | undefined;
};

function ChatTabView({ tab, active, onChat, onClose, mark, onDrag }: ChatTabProps) {
	const { t } = useMessages(messages);
	const { session, kind, title, label, project, state, forYou } = tab;
	const named = kind !== "ultimate" ? title : project === undefined ? "Ultimate" : `${project.name} · ${title}`;
	const href = useLinks().href({ kind: "workspace", workspace: session });
	const middle = (event: MouseEvent) => {
		if (event.button === MIDDLE && onClose !== undefined) {
			event.preventDefault();
			onClose();
		}
	};
	return (
		<span
			{...mark}
			className={styles.tab}
			data-active={active ? "" : undefined}
			data-kind={kind}
			data-ultimate-tab={title}
			data-ultimate-state={state}
		>
			<Tabs.Tab
				className={styles.link}
				nativeButton={false}
				onAuxClick={middle}
				onClick={(event) => {
					if (!active || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
					// The link to the chat that shows opens it anew, where what is unread begins.
					if (hasAny(forYou)) return onChat();
					event.preventDefault();
					onChat();
				}}
				onPointerDown={onDrag}
				// biome-ignore lint/a11y/useAnchorContent: Base UI puts the tab's content into it.
				render={<a aria-label={kind === "ultimate" ? named : undefined} draggable={false} href={href} />}
				title={named}
				value={session}
			>
				{kind === "ultimate" ? (
					<Tile project={project?.workspace} state={state} />
				) : label ? (
					<BranchTile hue={label.hue} state={state} />
				) : (
					<OwnTile session={session} state={state} />
				)}
				{kind === "ultimate" ? (
					<Whose project={project} />
				) : label?.topic ? (
					<Label {...label} />
				) : (
					<span className={styles.title}>{title}</span>
				)}
				<Count
					hue={kind === "ultimate" ? null : label?.hue}
					of={forYou.waits}
					who={kind === "ultimate" ? "ultimate" : label === undefined ? "other" : "branch"}
				/>
			</Tabs.Tab>
			{onClose === undefined ? null : (
				<IconButton aria-label={t("closeTab", title)} className={styles.close} onClick={onClose}>
					<CloseIcon />
				</IconButton>
			)}
		</span>
	);
}

/** Whose @ultimate it is, as the sidebar names it: the project by its name, the one above all by the wordmark. */
const Whose = ({ project }: Pick<ChatTab, "project">) =>
	project === undefined ? (
		<span className={styles.wordmark}>Ultimate</span>
	) : (
		<span className={styles.project}>{project.name}</span>
	);

const hasAny = ({ waits, news }: ForYou) => waits + news > 0;

/** A session among Pi Roam's panes, for its ⋯. */
const paneOf = (session: SessionId) => session as string as PaneId;

/**
 * What Pi Roam's chat pane shows, for the items plugins add to its tab's ⋯ (Share, Settings). An older Pi Roam
 * has no such field: there it stays `undefined`, and the ⋯ is as it was.
 */
type Shows = { readonly shows?: unknown };
const showsOf = (tab: object | undefined) => (tab as Shows | undefined)?.shows;

/** Pi Roam's ⋯ over all tabs, ours too; the chat shown here carries the chat pane's `shows`. */
function AllTabs({
	chats,
	others,
	shown,
	shows,
	onShow,
	onClose,
}: Omit<PaneTabMenuProps, "tabs"> & Pick<RowProps, "chats" | "others"> & Shows) {
	const links = useLinks();
	const sessionAt = (pane: PaneId) => chats?.tabs.find(({ session }) => paneOf(session) === pane)?.session;
	const tabs = [
		...(chats?.tabs ?? []).map(({ session, title, kind, label, project, state, forYou }) => ({
			pane: paneOf(session),
			title: kind === "ultimate" ? (project?.name ?? "Ultimate") : title,
			icon:
				kind === "own"
					? ownIcon(session)
					: iconOf(
							label && { hue: label.hue },
							state,
							kind === "ultimate" ? (project?.workspace ?? null) : undefined,
						),
			closable: kind === "coordinator",
			unseen: state === "unread" || hasAny(forYou),
			shows: session === chats?.here ? shows : undefined,
		})),
		...others,
	];
	return (
		<PaneTabMenu
			onClose={(panes) => {
				const ours = panes.flatMap((pane) => sessionAt(pane) ?? []);
				const theirs = panes.filter((pane) => sessionAt(pane) === undefined);
				if (theirs.length > 0) onClose(theirs);
				if (ours.length > 0) chats?.close(ours);
			}}
			onShow={(pane) => {
				const session = sessionAt(pane);
				if (session === undefined) onShow(pane);
				else if (session === chats?.here) onShow(CHAT);
				else links.open({ kind: "workspace", workspace: session });
			}}
			shown={shown === CHAT && chats !== undefined ? paneOf(chats.shown) : shown}
			tabs={tabs}
		/>
	);
}

/** One component per tile and state, as an icon is given as one. `ultimate`: whose, a project's or (`null`) the one above all. */
const icons = new Map<string, ComponentType>();
function iconOf(
	coordinator: Pick<Tab, "hue"> | undefined,
	state: State,
	ultimate: WorkspaceId | null | undefined,
): ComponentType {
	const above = ultimate === null;
	const key = `${above ? "above" : (ultimate ?? coordinator?.hue)} ${state}`;
	const icon =
		icons.get(key) ??
		(() => (
			<span className={styles.icon} data-ultimate-name={above ? "" : undefined}>
				{coordinator ? (
					<BranchTile {...coordinator} state={state} />
				) : (
					<Tile project={ultimate ?? undefined} state={state} />
				)}
			</span>
		));
	icons.set(key, icon);
	return icon;
}

/** The tile of a chat beside @ultimate: a specialist's sign, else @ultimate's in grey. Its room alone until it is known which. */
function OwnTile({ session, state }: { readonly session: SessionId; readonly state: State }) {
	const one = useSpecialistOf(session);
	if (one === "loading")
		return (
			<span className={styles.unknown}>
				<SideTile state={state} />
			</span>
		);
	return one === undefined ? <SideTile state={state} /> : <SpecialistTile sign={one.is?.sign} state={state} />;
}

const owns = new Map<SessionId, ComponentType>();
function ownIcon(session: SessionId): ComponentType {
	const icon =
		owns.get(session) ??
		(() => (
			<span className={styles.icon}>
				<OwnTile session={session} state="idle" />
			</span>
		));
	owns.set(session, icon);
	return icon;
}

const intoSight = (mark: Element | null) => mark?.scrollIntoView({ block: "nearest", inline: "nearest" });

/** A desktop's band, in place of Pi Roam's on every page: without @ultimate it has Pi Roam's tabs alone. */
export function OurTabBar({ band, tabs, focused, insertBefore, end, actions }: PaneTabBarProps) {
	const root = useRef<HTMLDivElement>(null);
	const { chats: found, here } = useChats(root);
	const active = tabs.find((tab) => tab.active);
	const chat = tabs.find((tab) => tab.pane === CHAT);
	const chats = chat === undefined ? undefined : found;
	const others = chats === undefined ? tabs : tabs.filter((tab) => tab !== chat);
	const insert = <span className={styles.insert} data-pane-insert="" ref={intoSight} />;
	// Ours stay first, so a tab dropped before the chat goes right after them.
	const before = chats !== undefined && insertBefore === CHAT ? (others[0]?.pane ?? null) : insertBefore;
	return (
		<>
			<div
				{...band}
				className={styles.band}
				data-focused={focused ? "" : undefined}
				data-pane-solo={tabs.length === 1 ? tabs[0]!.pane : undefined}
			>
				<span hidden ref={root} />
				<Tabs.Root className={styles.tabs} value={shownOf(chats, active?.pane)}>
					<ChatTabs
						chatMark={chat?.mark}
						chats={chats}
						onChat={() => actions.show(CHAT)}
						onDrag={(event) => actions.drag(CHAT, event)}
						others={others}
						shown={active?.pane}
					>
						{others.map((tab) => (
							<OtherTab
								actions={actions}
								index={tabs.indexOf(tab)}
								insert={before === tab.pane ? insert : null}
								key={tab.pane}
								tab={tab}
								tabs={tabs}
							/>
						))}
						{before === null ? insert : null}
					</ChatTabs>
				</Tabs.Root>
				{end === undefined || end === null ? null : (
					<span className={styles.end} data-pane-group-end="">
						{here === undefined ? end : <WithoutAway end={end} session={here} />}
					</span>
				)}
				{active === undefined ? null : (
					<AllTabs
						chats={chats}
						onClose={actions.close}
						onShow={actions.show}
						others={others}
						shown={active.pane}
						shows={showsOf(chat)}
					/>
				)}
			</div>
			{chats === undefined ? null : <Goodbye chats={chats} />}
		</>
	);
}

function OtherTab({ insert, ...tab }: PaneTabProps & { readonly insert: ReactNode }) {
	return (
		<>
			{insert}
			<PaneTab {...tab} />
		</>
	);
}

/** A phone's tabs, in place of Pi Roam's strip, whose tabs and + are no parts of their own: in the title bar (title-bar.tsx). */
export function OurStrip({ tabs }: { readonly tabs: SessionTabs }) {
	const { t } = useMessages(messages);
	const root = useRef<HTMLDivElement>(null);
	const { chats, name, here } = useChats(root);
	const inBar = useTabsInBar();
	// The title bar has no room for a title beside the tabs: without @ultimate the chat's tab has the session's name.
	const others =
		chats === undefined
			? tabs.views.map((tab) => (inBar && tab.pane === CHAT && name ? { ...tab, title: name } : tab))
			: tabs.views.filter(({ pane }) => pane !== CHAT);
	const { entries, things, make } = tabs;
	const adds = entries.length > 0 || make !== undefined || things.kind === "failed" || unopenedOf(things).length > 0;
	const view = ({ pane, title, unseen, shown, closable, pending }: SessionTab) => (
		<span
			className={styles.tab}
			data-active={shown ? "" : undefined}
			data-coding-chip={pane}
			data-pending={pending ? "" : undefined}
			key={pane}
		>
			<Tabs.Tab
				className={styles.link}
				onClick={() => tabs.show(pane)}
				onDoubleClick={() => tabs.keep(pane)}
				title={title}
				value={pane}
			>
				<span className={styles.title}>{title}</span>
				{unseen ? <span aria-label={t("unseen")} className={styles.unseen} role="img" /> : null}
			</Tabs.Tab>
			{shown && closable ? (
				<IconButton aria-label={t("closeTab", title)} className={styles.close} onClick={() => tabs.close([pane])}>
					<CloseIcon />
				</IconButton>
			) : null}
		</span>
	);
	const strip =
		chats === undefined && others.length < 2 && !adds ? null : (
			<div
				className={styles.band}
				data-coding-strip=""
				data-focused=""
				data-in-bar={inBar ? "" : undefined}
				data-strip=""
			>
				<div className={styles.tabs}>
					<ChatTabs chats={chats} onChat={() => tabs.show(CHAT)} others={others} shown={tabs.shown}>
						{others.map(view)}
					</ChatTabs>
				</div>
				{adds ? here === undefined ? <Add tabs={tabs} /> : <AddWithoutAway session={here} tabs={tabs} /> : null}
				<AllTabs
					chats={chats}
					onClose={tabs.close}
					onShow={tabs.show}
					others={others}
					shown={tabs.shown}
					shows={showsOf(tabs.views.find(({ pane }) => pane === CHAT))}
				/>
			</div>
		);
	return (
		<>
			<span data-ultimate-strip={strip === null ? undefined : ""} hidden ref={root} />
			{inBar && strip !== null ? <TitleBarItem id={TABS_ITEM}>{strip}</TitleBarItem> : strip}
			{chats === undefined ? null : <Goodbye chats={chats} />}
		</>
	);
}

/** Pi Roam's + of a desktop's band, with the things this reader put away left out of its list and its dot. */
function WithoutAway({ end, session }: { readonly end: ReactNode; readonly session: SessionId }) {
	const away = usePutAway(session);
	// Pi Roam hands the + as an element whose `things` are the choices: no part of its contract, so where that changes the
	// + shows them all, as before.
	if (away.size === 0 || !isValidElement<{ things?: SessionTabs["things"] }>(end)) return end;
	const things = end.props.things;
	if (things?.kind !== "ready") return end;
	return cloneElement(end, { things: { kind: "ready", rows: things.rows.filter(({ thing }) => !away.has(thing)) } });
}

/** The strip's +, with the things this reader put away left out. */
function AddWithoutAway({ tabs, session }: { readonly tabs: SessionTabs; readonly session: SessionId }) {
	const away = usePutAway(session);
	const { things } = tabs;
	if (away.size === 0 || things.kind !== "ready") return <Add tabs={tabs} />;
	return (
		<Add tabs={{ ...tabs, things: { kind: "ready", rows: things.rows.filter(({ thing }) => !away.has(thing)) } }} />
	);
}

const unopenedOf = (things: SessionTabs["things"]) => (things.kind === "ready" ? things.rows : []);

/** The strip's +: Pi Roam's choices in Pi Roam's sheet. */
function Add({ tabs: { entries, things, make, open } }: { readonly tabs: SessionTabs }) {
	const { t } = useMessages(messages);
	const iconOf = useKindIcon();
	const [isOpen, setOpen] = useState(false);
	// The next sheet or view takes the history entry this sheet leaves, so it comes once this one ended.
	const next = useRef<() => void>(undefined);
	return (
		<>
			<IconButton
				aria-haspopup="dialog"
				aria-label={t("addView")}
				className={styles.end}
				data-coding-add=""
				onClick={() => setOpen(true)}
			>
				<AddIcon />
				{unopenedOf(things).length > 0 ? <span aria-hidden className={styles.unopened} /> : null}
			</IconButton>
			{isOpen ? (
				<RowSheet
					Icon={AddIcon}
					line={null}
					onClose={() => {
						setOpen(false);
						next.current?.();
						next.current = undefined;
					}}
					title={t("add")}
				>
					{({ close }) => (
						<div data-coding-add-menu="">
							<RowList>
								{entries.map(({ part, title, icon }) => (
									<ChoiceRow
										Icon={icon}
										key={part}
										name={title}
										onChoose={() => {
											close();
											open({ kind: "part", part });
										}}
									/>
								))}
								{unopenedOf(things).map(({ thing, name, kind }) => (
									<ChoiceRow
										Icon={iconOf(kind)}
										key={thing}
										name={name}
										onChoose={() => {
											close();
											open({ kind: "thing", thing });
										}}
									/>
								))}
								{make === undefined ? null : (
									<ChoiceRow
										Icon={AddIcon}
										name={t("newThing")}
										onChoose={() => {
											next.current = make;
											close();
										}}
									/>
								)}
							</RowList>
							{things.kind === "failed" ? <ErrorLine text={things.error} /> : null}
						</div>
					)}
				</RowSheet>
			) : null}
		</>
	);
}

/** On @ultimate's page: which coordinators went away under this person's eyes, and what they had not sent to one. */
function Goodbye({ chats: { place, ultimate, here } }: { readonly chats: Chats }) {
	const [all, set] = useGoodbyes(place);
	const shown = here === ultimate ? all : [];
	return shown.map((each) => (
		<GoodbyeLine
			key={each.session}
			of={each}
			onClose={() => set((before) => before.filter(({ session }) => session !== each.session))}
			ultimate={ultimate}
		/>
	));
}

type GoodbyeProps = {
	readonly of: ReturnType<typeof useGoodbyes>[0][number];
	readonly ultimate: SessionId;
	readonly onClose: () => void;
};

function GoodbyeLine({ of: { session, title, how, unsent }, ultimate, onClose }: GoodbyeProps) {
	const { t } = useMessages(messages);
	const branch = useBranchOf(ultimate, session);
	return (
		<div className={styles.goodbye} data-ultimate-goodbye={how}>
			{branch === undefined || branch === "loading" ? null : <TiledLabel {...branch} />}
			<p>
				{t(how === "landed" ? "tabLanded" : "tabConcluded", title)}
				{unsent === "" ? null : (
					<>
						{` ${t("unsent")}`}
						<q>{unsent}</q>
					</>
				)}
			</p>
			{unsent === "" ? null : <CopyButton value={unsent} />}
			<IconButton aria-label={t("close")} density="compact" hierarchy="tertiary" onClick={onClose}>
				<CloseIcon />
			</IconButton>
		</div>
	);
}

/** How far a project's tabs are scrolled: each chat draws them anew. */
const Scrolled = shellPlugin.pageSlot<number>("tabs-scrolled", { initial: 0 });

/** Keeps the tabs scrolled as they were, with the shown one in sight, and marks the edges where one is cut (`data-cut`). */
function useScroll(
	scroller: RefObject<HTMLElement | null>,
	place: WorkspaceId | undefined,
	shown: string | null,
	count: number,
): void {
	const [left, setLeft] = usePageSlot(Scrolled, place ?? "");
	// In a phone's title bar they are drawn before they stand in the page, where nothing scrolls yet.
	const [width, setWidth] = useState(0);
	// biome-ignore lint/correctness/useExhaustiveDependencies: where it stands is read once, when the project is known.
	useLayoutEffect(() => {
		if (scroller.current && place !== undefined) scroller.current.scrollLeft = left;
	}, [scroller, place, width > 0]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: another tab, more of them or less room move the shown one.
	useLayoutEffect(() => {
		scroller.current?.querySelector("[data-active]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
	}, [scroller, shown, count, width]);
	useLayoutEffect(() => {
		const element = scroller.current;
		const row = element?.firstElementChild;
		if (!element || !row) return;
		const mark = () => {
			const edges = element.getBoundingClientRect();
			const tabs = row.getBoundingClientRect();
			// A pixel for rounding at a zoom that isn't whole.
			const cut = [tabs.left < edges.left - 1 ? "left" : "", tabs.right > edges.right + 1 ? "right" : ""];
			element.dataset.cut = cut.join(" ").trim();
		};
		const scrolled = () => {
			mark();
			if (place !== undefined) setLeft(element.scrollLeft);
		};
		const resized = new ResizeObserver(() => {
			mark();
			setWidth(element.clientWidth);
		});
		resized.observe(element);
		resized.observe(row);
		element.addEventListener("scroll", scrolled, { passive: true });
		mark();
		return () => {
			resized.disconnect();
			element.removeEventListener("scroll", scrolled);
		};
	}, [scroller, place, setLeft]);
}
