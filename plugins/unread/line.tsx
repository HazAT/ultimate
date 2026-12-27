// The "New" line of the chat on the page: above the first thing that came after the newest answer its reader had seen. It
// stays where it is while they read, and goes once they left with everything seen. A chat with an answer marked as meant for
// them opens there. Drawn with CSS on Pi Roam's row, whose key holds an answer's time: the row may go and come back as the
// chat is scrolled, and nothing of ours has to stand in elements Pi Roam owns.
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation, ReadAt, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	type EntryRecord,
	useAction,
	useHeld,
	useLinks,
	useMessages,
	usePageView,
	useScreenId,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { styled } from "../shared/styled.ts";
import type { Marked } from "./contract.ts";
import { messages } from "./messages.ts";
import { ALL_READ, useMarked } from "./read.ts";

/** The chat on this page, if it shows one. */
export function NewLine() {
	const page = usePageView();
	// Asked for with the page, so that a chat that opens knows at once.
	useMarked();
	const path = page.kind === "app" || page.kind === "target" ? page.path : [];
	const at = path.at(-1);
	const place = path.at(-2)?.workspace;
	if (at?.kind !== SessionWorkspace.name || place === undefined) return null;
	return <Visit key={at.workspace} place={place} session={at.workspace as SessionId} />;
}

const CHILDREN = ["children"] as const;

/** How long an answer may be on screen before Pi Roam's read mark says so, in ms. */
const READING = 2_000;

function Visit({ session, place }: { readonly session: SessionId; readonly place: WorkspaceId }) {
	const above = useWorkspace(place, CHILDREN);
	const row =
		above.kind === "ready" ? above.held.data.children.rows.find(({ workspace }) => workspace === session) : undefined;
	const presence = row?.presence.kind === "present" ? row.presence : undefined;
	const { answeredAt, main } = (presence?.summary ?? {}) as { answeredAt?: number; main?: ConversationKey };
	const mark = presence?.marks[ReadAt.name];
	const read = typeof mark === "number" ? mark : undefined;
	const isNew = read !== undefined && answeredAt !== undefined && read < answeredAt;
	/** The answer the line stands below, by its time. */
	const [after, setAfter] = useState<number>();
	const opened = useRef(false);
	const isKnown = presence !== undefined;
	useEffect(() => {
		if (!isKnown) return;
		// As the chat opens, and while nobody looks: at once. Else the reader may be at the end, where they see it come.
		const wait = opened.current && document.visibilityState === "visible" ? READING : 0;
		opened.current = true;
		if (!isNew || after !== undefined) return;
		if (wait === 0) return setAfter(read);
		const timer = setTimeout(() => setAfter(read), wait);
		return () => clearTimeout(timer);
	}, [isKnown, isNew, read, after]);
	useEffect(() => {
		const left = () => {
			if (document.visibilityState === "hidden" && !isNew) setAfter(undefined);
		};
		document.addEventListener("visibilitychange", left);
		return () => document.removeEventListener("visibilitychange", left);
	}, [isNew]);
	useEffect(() => {
		const allRead = () => setAfter(undefined);
		window.addEventListener(ALL_READ, allRead);
		return () => window.removeEventListener(ALL_READ, allRead);
	}, []);
	return (
		<>
			{after === undefined ? null : <Line after={after} />}
			{isKnown && main !== undefined ? (
				<Jump after={isNew ? (after ?? read) : after} main={main} session={session} />
			) : null}
		</>
	);
}

const OWN = ':where([data-row-key]):has([data-transcript-user="own"])';
/** How many messages of the reader's own may follow the last answer they saw: the line stands below those. */
const OWN_MOST = 5;

/** The row right below answer `after` and what the reader wrote themselves after it. */
const rowBelow = (after: number) =>
	Array.from(
		{ length: OWN_MOST + 1 },
		(_, own) =>
			`[data-transcript] [data-row-key="a:${after}"]${` + ${OWN}`.repeat(own)} + [data-row-key]:not(${OWN})`,
	);

/** A message of the reader's own with the context it was sent into below it (`ultimate.context`), on touch always. */
const WITH_FOOT = `${OWN}:has([data-context-foot] > *)`;

function Line({ after }: { readonly after: number }) {
	const { t } = useMessages(messages);
	const word = t("new");
	useLayoutEffect(() => {
		const above = rowBelow(after).map((row) => `${row}::before`);
		return styled(`${rowBelow(after).join()} {
			margin-block-start: var(--ultimate-gap-turn, 0px);
		}
		@media (hover: none) {
			${WITH_FOOT} + :is(${rowBelow(after).join()}) {
				margin-block-start: calc(1.25rem + var(--ultimate-gap-part, 0.75rem));
			}
		}
		${above.join()} {
			display: block;
			margin-block-end: var(--ultimate-gap-part, 0.75rem);
			background: linear-gradient(var(--ultimate-new)) no-repeat left center / calc(100% - ${word.length + 1}ch) 1px;
			color: var(--ultimate-new);
			content: ${JSON.stringify(word)};
			font: 600 var(--semantic-typography-ui-tertiary-font-size) / 1 var(--semantic-font-family-ui);
			text-align: end;
		}`);
	}, [after, word]);
	return null;
}

type JumpProps = {
	readonly session: SessionId;
	readonly main: ConversationKey;
	/** Where the line stands. */
	readonly after: number | undefined;
};

/** Brings the reader to what is meant for them, each time they open the chat while something is. */
function Jump({ session, main, after }: JumpProps) {
	const screen = useScreenId();
	const page = usePageView();
	const { marked } = useMarked();
	const first = marked?.find((each) => each.session === session);
	const [done, setDone] = useState<string>();
	const isPlain = page.kind === "app" && page.piece.length === 0;
	useEffect(() => {
		// Nothing to show as it opened: what comes later moves nobody.
		if (marked !== undefined && done !== screen && (first === undefined || !isPlain)) setDone(screen);
	}, [marked, first, done, screen, isPlain]);
	if (first === undefined || done === screen || !isPlain) return null;
	return (
		<Going after={after} first={first} key={screen} main={main} onDone={() => setDone(screen)} session={session} />
	);
}

const NOTHING = [] as const;
/** The most entries one read answers. */
const PAGE = 100;

type GoingProps = JumpProps & {
	/** The oldest answer meant for them. */
	readonly first: Marked;
	readonly onDone: () => void;
};

/** Scrolls the chat to the line, or to the first marked answer where that stands above it; until then nothing is there to see. */
function Going({ session, main, after, first, onDone }: GoingProps) {
	const { see } = useMarked();
	const links = useLinks();
	const hold = useHeld(AgentConversation, { session, conversation: main }, NOTHING);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const { overlap } = useAction(held);
	const [isFar, setFar] = useState(false);
	// Nobody sees the chat's end on the way, nor counts what stands there as seen.
	useLayoutEffect(() => {
		const show = styled(`[data-coding-session="${session}"] ${LIST} { visibility: hidden; }`);
		const timer = setTimeout(show, HIDDEN);
		return () => {
			clearTimeout(timer);
			show();
		};
	}, [session]);
	const done = useRef(onDone);
	done.current = onDone;
	const { at, id } = first;
	// All the way, also while an answer far up is looked for.
	useEffect(() => {
		const stop = () => done.current();
		for (const event of READER) window.addEventListener(event, stop);
		return () => {
			for (const event of READER) window.removeEventListener(event, stop);
		};
	}, []);
	useEffect(() => {
		if (isFar) return;
		const rows = [...(after !== undefined && after < at ? [rowBelow(after).join()] : []), `[data-row-key="a:${at}"]`];
		let still = 0;
		let tries = 0;
		let frame = 0;
		const go = () => {
			cancelAnimationFrame(frame);
			const scroller = document.querySelector(
				`[data-coding-session="${session}"] [data-transcript="${main}"] ${LIST}`,
			);
			if (!scroller?.querySelector("[data-row-key]")) return;
			const target = rows.map((row) => scroller.querySelector(row)).find((row) => row !== null);
			if (target === undefined) return setFar(true);
			const off = target.getBoundingClientRect().top - scroller.getBoundingClientRect().top - ROOM;
			const { scrollTop } = scroller;
			// Pi Roam's list follows its end until it hears of the move, and takes one back to where it just was for its own.
			if (Math.abs(off) > ROOM / 2) scroller.scrollTop += off + (tries++ % 3) * 3;
			still = Math.abs(scroller.scrollTop - scrollTop) < 1 ? still + 1 : 0;
			if (still >= STILL) done.current();
			else frame = requestAnimationFrame(go);
		};
		// Before the browser paints the rows for the first time.
		const rowsCome = new MutationObserver(go);
		rowsCome.observe(document.body, { childList: true, subtree: true });
		go();
		return () => {
			cancelAnimationFrame(frame);
			rowsCome.disconnect();
		};
	}, [session, main, after, at, isFar]);
	const read = held?.can.read;
	useEffect(() => {
		if (!isFar || read === undefined) return;
		let wanted = true;
		void overlap(async (ctx) => {
			for (let before = {}; ; ) {
				const page = await read.entries({ ...before, limit: PAGE }, ctx);
				const entries = page.items as EntryRecord[];
				const found = entries.find(({ kind, model }) => kind === "pi.assistant" && model?.[0]?.timestamp === at);
				const oldest = entries[0];
				if (found !== undefined || !page.more || oldest === undefined) return found?.id;
				before = { maxEntry: oldest.id - 1 };
			}
		}).then((entry) => {
			if (!wanted || entry.kind !== "done") return;
			done.current();
			// One that no chat has any more would stay unread for good.
			if (entry.value === undefined) return void see([id]);
			links.replace(
				{ kind: "workspace", workspace: session },
				{ kind: "piece", piece: ["~c", main, "~entry", String(entry.value)] },
			);
		});
		return () => {
			wanted = false;
		};
	}, [isFar, read, overlap, at, id, see, links, session, main]);
	return null;
}

/** The longest a chat stays hidden on the way, in ms. */
const HIDDEN = 1_500;
/** Frames in which the chat stood where it was brought. */
const STILL = 3;
/** Pi Roam's list, and the room left above what the chat is brought to, below the list's fade, in pixels. */
const LIST = "[data-transcript-scroller]";
const ROOM = 24;
/** What says that the reader moves the chat themselves. */
const READER = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
