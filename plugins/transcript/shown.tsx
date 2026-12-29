// What a chat showed beside it, at its top right: each thing once, the newest first, as a small live picture of it with its name
// under it. A press opens it beside the chat, as its "Shown" row does. Where the chat has no room beside its column of text it is
// a key that opens the list over the chat; on a phone that key stands above the message box of the session's own chat.
import {
	bool,
	type ManagedRow,
	type SessionId,
	type ThingId,
	ThingPlace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	DockToRightIcon,
	HostedView,
	locatedThing,
	navigate,
	Popover,
	useHeld,
	useKindIcon,
	useLinks,
	useLocate,
	useMessages,
	useNames,
	useNarrowViewport,
	usePageSlot,
	usePopup,
} from "@earendil-works/pi-roam/v1/web";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import { useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { guarded } from "../shared/guard.tsx";
import { Shown as ShownContract, type ShownThing } from "./contract.ts";
import { messages } from "./messages.ts";
import { transcriptPlugin } from "./plugin.ts";
import styles from "./shown.module.css";

type Of = { readonly session: SessionId; readonly conversation: ConversationKey };

/** Folded to its key, for this person on this device, in every chat. */
const Folded = transcriptPlugin.pageSlot<boolean>("shown-folded", {
	initial: false,
	stored: { version: 1, schema: bool() },
});

const THINGS = ["things"] as const;

/** The chat's width from which the list stands beside its column of text: 43rem of text, and 12 on either side. */
const ROOMY_REM = 67;

/**
 * The top right of a chat: `children` (another plugin's key, as to a branch's changes) and what the chat showed, side by side
 * where the chat is narrow, one below the other at its corner where it is wide. Takes no room while neither has anything.
 */
export const ChatCorner = guarded(
	"the top right of a chat",
	function ChatCorner({ session, conversation, children }: Of & { readonly children?: ReactNode }) {
		const corner = useRef<HTMLDivElement>(null);
		const roomy = useRoomy(corner);
		return (
			<div className={styles.corner} data-ultimate-corner="" ref={corner}>
				<div className={styles.stack}>
					{children}
					<InChat conversation={conversation} roomy={roomy} session={session} />
				</div>
			</div>
		);
	},
);

/** On a phone, above the message box of the session's own chat. */
export const ShownInBox = guarded(
	"what the chat showed, above the message box",
	function ShownInBox({ session }: { readonly session: SessionId }) {
		const narrow = useNarrowViewport();
		const main = useMainConversation(session);
		if (!narrow || main.kind !== "ready" || main.main === null) return null;
		return <Things at="box" conversation={main.main} session={session} />;
	},
);

function InChat({ session, conversation, roomy }: Of & { readonly roomy: boolean }) {
	const narrow = useNarrowViewport();
	const main = useMainConversation(session);
	// On a phone the session's own chat has it above the message box.
	if (narrow && (main.kind !== "ready" || main.main === conversation)) return null;
	return <Things at={roomy && !narrow ? "beside" : "key"} conversation={conversation} session={session} />;
}

function useRoomy(corner: RefObject<HTMLDivElement | null>) {
	const [roomy, setRoomy] = useState(false);
	useEffect(() => {
		const element = corner.current!;
		const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
		const observer = new ResizeObserver(([entry]) => setRoomy(entry!.contentRect.width >= ROOMY_REM * rem));
		observer.observe(element);
		return () => observer.disconnect();
	}, [corner]);
	return roomy;
}

/** A thing as the reader sees it, once it is known: its name and kind, and where it opens. */
type Seen = { readonly thing: ThingId; readonly workspace: WorkspaceId; readonly row: ManagedRow; readonly at: number };

type At = "beside" | "key" | "box";

function Things({ session, conversation, at }: Of & { readonly at: At }) {
	const hold = useHeld(ShownContract, { session, conversation }, THINGS);
	const things = hold.kind === "ready" ? hold.held.data.things : [];
	const [seen, setSeen] = useState<ReadonlyMap<string, Seen>>(new Map());
	const onSeen = useCallback((thing: string, value: Seen | undefined) => {
		setSeen((before) => {
			if (before.get(thing) === value) return before;
			const next = new Map(before);
			if (value === undefined) next.delete(thing);
			else next.set(thing, value);
			return next;
		});
	}, []);
	// Each thing once, and of things of one kind and name the newest: an agent often makes a new one in place of the one before.
	const shown = useMemo(() => {
		const names = new Set<string>();
		return things.flatMap(({ thing }) => {
			const each = seen.get(thing);
			if (each === undefined) return [];
			const name = `${each.row.kind} ${each.row.name}`;
			if (names.has(name)) return [];
			names.add(name);
			return [each];
		});
	}, [things, seen]);
	return (
		<>
			{things.map((each) => (
				<Locate key={each.thing} onSeen={onSeen} session={session} shown={each} />
			))}
			{shown.length === 0 ? null : at === "beside" ? <Beside shown={shown} /> : <Key at={at} shown={shown} />}
		</>
	);
}

/** Finds where the reader sees a thing (`ThingItem`'s rule: where it lives, else from the session); nothing for one they may not. */
function Locate({
	session,
	shown,
	onSeen,
}: {
	readonly session: SessionId;
	readonly shown: ShownThing;
	readonly onSeen: (thing: string, seen: Seen | undefined) => void;
}) {
	const thing = shown.thing as ThingId;
	const place = useHeld(ThingPlace, { thing }, PLACE);
	const home = place.kind === "ready" && place.held.data.workspace !== "" ? place.held.data.workspace : undefined;
	const fromHome = useLocate(home === undefined ? undefined : { kind: "thing", workspace: home, thing });
	const homeRow = usable(locatedThing(fromHome));
	const settled = place.kind !== "loading" && (home === undefined || fromHome.kind !== "loading");
	const fromSession = useLocate(
		settled && homeRow === undefined ? { kind: "thing", workspace: session, thing } : undefined,
	);
	const sessionRow = usable(locatedThing(fromSession));
	const row = homeRow ?? sessionRow;
	const workspace = homeRow !== undefined ? home : session;
	const { at } = shown;
	const seen = useMemo(
		() => (row === undefined || workspace === undefined ? undefined : { thing, workspace, row, at }),
		[thing, workspace, row, at],
	);
	useEffect(() => onSeen(thing, seen), [onSeen, thing, seen]);
	useEffect(() => () => onSeen(thing, undefined), [onSeen, thing]);
	return null;
}

const PLACE = ["workspace"] as const;

function usable(row: ManagedRow | undefined): ManagedRow | undefined {
	return row?.letIn === true && !row.hidden ? row : undefined;
}

/** Beside the chat's text: the key that folds it, and the things below it. */
function Beside({ shown }: { readonly shown: readonly Seen[] }) {
	const { t } = useMessages(messages);
	const [folded, setFolded] = usePageSlot(Folded);
	const words = t(folded ? "shownUnfold" : "shownFold", shown.length);
	return (
		<section aria-label={t("shownTitle")} className={styles.beside} data-ultimate-shown="">
			<button
				aria-expanded={!folded}
				aria-label={words}
				className={styles.key}
				data-ultimate-key=""
				onClick={() => setFolded(!folded)}
				title={words}
				type="button"
			>
				<KeyWords count={shown.length} />
			</button>
			{folded ? null : <List shown={shown} />}
		</section>
	);
}

/** Where there is no room beside the text: a key that opens the list over the chat. */
function Key({ shown, at }: { readonly shown: readonly Seen[]; readonly at: At }) {
	const { t } = useMessages(messages);
	const popup = usePopup();
	const { onOpenChange } = popup;
	const words = t("shownOpen", shown.length);
	return (
		<div className={styles.place} data-at={at} data-subagents-bar={at === "box" ? "" : undefined}>
			<Popover.Root popup={popup}>
				<Popover.Trigger
					aria-label={words}
					className={styles.key}
					data-ultimate-key=""
					data-ultimate-shown=""
					title={words}
				>
					<KeyWords count={shown.length} />
				</Popover.Trigger>
				<Popover.Portal>
					<Popover.Positioner
						align="end"
						className={styles.over}
						side={at === "box" ? "top" : "bottom"}
						sideOffset={6}
					>
						<Popover.Popup className={styles.popup} data-ultimate-shown-list="">
							<Popover.Title className={styles.title}>{t("shownTitle")}</Popover.Title>
							<List onOpened={() => onOpenChange(false)} shown={shown} />
						</Popover.Popup>
					</Popover.Positioner>
				</Popover.Portal>
			</Popover.Root>
		</div>
	);
}

function KeyWords({ count }: { readonly count: number }) {
	const { t } = useMessages(messages);
	return (
		<>
			<DockToRightIcon />
			<span>{t("shownKey")}</span>
			<span className={styles.count}>{count}</span>
		</>
	);
}

function List({ shown, onOpened }: { readonly shown: readonly Seen[]; readonly onOpened?: () => void }) {
	return (
		<ol className={styles.list}>
			{shown.map((each) => (
				<li key={each.thing}>
					<Tile onOpened={onOpened} seen={each} />
				</li>
			))}
		</ol>
	);
}

/** A thing: its live picture, its name and its kind; a press opens it beside the chat. */
function Tile({ seen, onOpened }: { readonly seen: Seen; readonly onOpened?: (() => void) | undefined }) {
	const { t, locale } = useMessages(messages);
	const names = useNames();
	const side = useSessionSide();
	const links = useLinks();
	const { thing, workspace, row, at } = seen;
	const title = names.thing(row.kind, row.name);
	const words = t("shownOpenThing", title);
	const open = () => {
		onOpened?.();
		if (side !== undefined) side.open(thing);
		else navigate(links.href({ kind: "thing", workspace, thing }));
	};
	return (
		<button
			aria-label={words}
			className={styles.tile}
			data-ultimate-shown-thing={thing}
			onClick={open}
			title={words}
			type="button"
		>
			<Picture seen={seen} />
			<span className={styles.name}>{title}</span>
			<span className={styles.about}>
				{names.kind(row.kind)} · {clock(at, locale)}
			</span>
		</button>
	);
}

/** Pi Roam's widgets: their view is a frame of another origin. */
const WIDGET = "pi.html-widgets.widget";

/**
 * The thing's own view, small and live, but nothing in it can be pressed or take the focus. It is drawn only while it is near
 * the screen; until then, and for a view that draws nothing, the kind's sign. A widget on a phone keeps the sign: Chromium
 * paints a frame made small on a screen of several pixels per point only in part.
 */
function Picture({ seen }: { readonly seen: Seen }) {
	const Icon = useKindIcon()(seen.row.kind);
	const narrow = useNarrowViewport();
	const live = !(narrow && seen.row.kind === WIDGET);
	const box = useRef<HTMLSpanElement>(null);
	const [near, setNear] = useState(false);
	useEffect(() => {
		const observer = new IntersectionObserver((entries) => setNear(entries.some((each) => each.isIntersecting)));
		observer.observe(box.current!);
		return () => observer.disconnect();
	}, []);
	const [piece, setPiece] = useState<readonly string[]>([]);
	return (
		<span className={styles.picture} ref={box}>
			<span className={styles.sign}>
				<Icon />
			</span>
			{near && live ? (
				<span className={styles.live} inert>
					<HostedView
						onPiece={setPiece}
						piece={piece}
						target={{ kind: "thing", workspace: seen.workspace, thing: seen.thing }}
					/>
				</span>
			) : null}
		</span>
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
