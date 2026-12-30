// The key at the start of the shelf over a chat's foot that brings its reader to what waits for them there, while that stands
// above what they see: an open question of theirs first, the oldest of them; else an answer marked as meant for them; else the
// "New" line. A press glides there and outlines it for a moment; what the chat hasn't loaded, Pi Roam's own address of an entry
// loads and brings into sight. A target once reached, by the key or by scrolling, is done with: the key goes on to the next.
// A question comes back when the chat is opened again while it waits.
import { RequestInbox, type SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ArrowUpwardIcon, useAction, useHeld, useMessages, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useMemo, useRef, useState } from "react";
import { hueClass, StoppedRequest, useBranchOf, useIsUltimate } from "../branches/contract.web.ts";
import { guarded } from "../shared/guard.tsx";
import { INBOX_ONLY, TO_READ } from "../shared/questions.ts";
import { HUE, useSpecialistOf } from "../specialists/contract.web.ts";
import { useFindEntry, useGoToEntry } from "./find.ts";
import { rowBelow } from "./line.tsx";
import { messages } from "./messages.ts";
import { useMarked } from "./read.ts";
import { NewAfter, Reached } from "./slots.ts";
import styles from "./waiting.module.css";

type Props = { readonly session: SessionId };

export const WaitingKey = guarded("the key to what waits for you", ({ session }: Props) => {
	const main = useMainConversation(session);
	return main.kind === "ready" && main.main ? <Waiting main={main.main} session={session} /> : null;
});

/**
 * A question card by its request, and by its entry where it is Pi Roam's own (a landing's); a marked answer, or the one the
 * "New" line stands below, by its time.
 */
type Target =
	| { readonly kind: "question"; readonly request: string; readonly entry: number | undefined }
	| { readonly kind: "marked" | "new"; readonly at: number };

type Of = { readonly session: SessionId; readonly main: ConversationKey };

function Waiting({ session, main }: Of) {
	const { t } = useMessages(messages);
	const questions = useQuestions(session, main);
	const { marked } = useMarked();
	const [after] = usePageSlot(NewAfter, session);
	const targets = useMemo(
		(): Target[] => [
			...questions.map((question) => ({ kind: "question" as const, ...question })),
			...(marked ?? [])
				.filter((each) => each.session === session)
				.map(({ at }) => ({ kind: "marked" as const, at }))
				.sort((a, b) => a.at - b.at),
			...(after === null ? [] : [{ kind: "new" as const, at: after }]),
		],
		[questions, marked, session, after],
	);
	// An answer or the "New" line reached is done with on this device; a question only until the chat is opened again, as
	// it waits until it is answered or dismissed.
	const [stored, setStored] = usePageSlot(Reached, session);
	const [asked, setAsked] = useState<readonly string[]>([]);
	const reached = useMemo(() => [...stored, ...asked], [stored, asked]);
	const reach = (target: Target) => {
		const id = idOf(target);
		if (reached.includes(id)) return;
		if (target.kind === "question") setAsked((before) => [...before, id]);
		// Each time it is set, it is written to the browser's storage.
		else setStored((before) => [...before, id].slice(-REACHED));
	};
	const left = useMemo(() => targets.filter((target) => !reached.includes(idOf(target))), [targets, reached]);
	const target = useFirstAbove(session, main, left, reach);
	const who = useWho(session);
	const key = useRef<HTMLButtonElement>(null);
	const find = useFindEntry(session, main);
	const goTo = useGoToEntry();
	if (target === undefined) return null;
	const press = () => {
		reach(target);
		const tint = getComputedStyle(key.current!).getPropertyValue("--waiting-tint");
		const scroller = scrollerOf(session, main);
		const place = scroller && placeOf(scroller, target);
		if (scroller && place) return glide(scroller, place, tint);
		const reveal = (entry: number) => {
			goTo(session, main, entry);
			arrive(session, main, target, tint, () => goTo(session, main));
		};
		if (target.kind === "question" && target.entry !== undefined) return reveal(target.entry);
		void find?.(target.kind === "question" ? { request: target.request } : { at: target.at }).then((entry) => {
			if (entry.kind === "done" && entry.value !== undefined) reveal(entry.value);
		});
	};
	const title = t(`${target.kind}Go`);
	return (
		<button
			aria-label={title}
			className={`${styles.key} ${hueClass}`}
			data-hue={target.kind === "question" ? who.hue : undefined}
			// What Pi Roam's dock shows its line for.
			data-subagents-bar=""
			data-ultimate-key=""
			data-ultimate-waiting={target.kind}
			data-who={target.kind === "question" ? who.who : undefined}
			onClick={press}
			ref={key}
			title={title}
			type="button"
		>
			<ArrowUpwardIcon />
			<span className={styles.word}>{t(target.kind)}</span>
			{target.kind === "question" ? (
				<span className={styles.count}>{questions.length}</span>
			) : target.kind === "marked" ? (
				<span className={styles.dot} />
			) : null}
		</button>
	);
}

const REVISION = ["revision"] as const;
type Question = { readonly request: string; readonly entry: number | undefined };
const NONE: readonly Question[] = [];

/**
 * The question cards in this chat that wait for this reader, the oldest first: what the sidebar counts for them
 * (`ultimate.shell`). Pi Roam names the entry of a card of its own; ours (`ultimate.ask`) stand in their tool's step.
 */
function useQuestions(session: SessionId, main: ConversationKey): readonly Question[] {
	const hold = useHeld(RequestInbox, {}, REVISION);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const revision = held?.data.revision;
	const { overlap } = useAction(held);
	const [questions, setQuestions] = useState(NONE);
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new revision is what asks for the page again.
	useEffect(() => {
		if (held === undefined) return;
		let shown = true;
		void overlap(async (ctx) => {
			let { rows, next } = await held.plain.actionablePage({ limit: 100 }, ctx);
			while (next !== undefined) {
				const page = await held.plain.actionablePage({ limit: 100, after: next }, ctx);
				rows = [...rows, ...page.rows];
				next = page.next;
			}
			return rows;
		}).then((reply) => {
			if (!shown || reply.kind !== "done") return;
			const waiting = reply.value
				.filter(
					({ type, conversation }) =>
						conversation?.session === session &&
						// Pi Roam's card in a helper's conversation stands in its tab, not here.
						(conversation.key === main || conversation.entry === undefined) &&
						!INBOX_ONLY.has(type) &&
						!TO_READ.has(type) &&
						type !== StoppedRequest.name,
				)
				.sort((a, b) => a.raisedAt - b.raisedAt)
				.map(({ request, conversation }) => ({
					request,
					entry: conversation!.entry === undefined ? undefined : Number(conversation!.entry),
				}));
			setQuestions((before) => (JSON.stringify(before) === JSON.stringify(waiting) ? before : waiting));
		});
		return () => {
			shown = false;
		};
	}, [held, revision, overlap, session, main]);
	return questions;
}

/** Whose colour a question of this chat's agent has, as its number in the sidebar. */
function useWho(session: SessionId): { readonly who: string; readonly hue: string | undefined } {
	const ultimate = useIsUltimate(session);
	const branch = useBranchOf(session, session);
	const specialist = useSpecialistOf(session);
	if (ultimate === true) return { who: "ultimate", hue: undefined };
	if (typeof branch === "object") return { who: "branch", hue: branch.hue ?? undefined };
	if (typeof specialist === "object") return { who: "specialist", hue: HUE };
	return { who: "other", hue: undefined };
}

/** Pi Roam's list of the chat's main conversation. */
const scrollerOf = (session: SessionId, main: ConversationKey) =>
	document.querySelector<HTMLElement>(
		`[data-coding-session="${session}"] [data-transcript="${main}"] [data-transcript-scroller]`,
	);

/** Where the list draws the target: a question card of ours itself, else its row. */
function placeOf(scroller: Element, target: Target): HTMLElement | null {
	if (target.kind === "question" && target.entry === undefined)
		return scroller.querySelector(`[data-ask="${target.request}"], [data-todo="${target.request}"]`);
	if (target.kind === "question")
		return scroller.querySelector(`[data-scroll-anchor="entry:${target.entry}"]`)?.closest("[data-row-key]") ?? null;
	if (target.kind === "marked") return scroller.querySelector(`[data-row-key="a:${target.at}"]`);
	return scroller.querySelector(rowBelow(target.at).join());
}

/** The room left above what the chat glides to, in pixels: below the list's fade at its top. */
const ROOM = 24;
/** How far into that room its head may stand while it still counts as out of sight. */
const HIDDEN = ROOM / 2;

/**
 * Whether the target's head stands above what the list shows: a card of which only the buttons show still counts. One it
 * doesn't draw is older than what it draws, as the list draws all from what it shows to the end; where Pi Roam names the
 * entry, that is known.
 */
function isAbove(scroller: HTMLElement, target: Target): boolean {
	const place = placeOf(scroller, target);
	if (place !== null) return place.getBoundingClientRect().top < scroller.getBoundingClientRect().top + HIDDEN;
	const first = scroller.querySelector('[data-row-key][data-scroll-anchor^="entry:"]');
	if (first === null) return false;
	if (target.kind !== "question" || target.entry === undefined) return true;
	return target.entry < Number(first.getAttribute("data-scroll-anchor")!.slice("entry:".length));
}

/** What names a target among those reached. */
const idOf = (target: Target) =>
	target.kind === "question" ? `question:${target.request}` : `${target.kind}:${target.at}`;
/** The most targets kept as reached per chat: the newest. */
const REACHED = 50;

/** Whether the target's head stands where the list shows it. */
function isShown(scroller: HTMLElement, target: Target): boolean {
	const top = placeOf(scroller, target)?.getBoundingClientRect().top;
	const shown = scroller.getBoundingClientRect();
	return top !== undefined && top >= shown.top + HIDDEN && top < shown.bottom;
}

/** How long a target stands in sight on a page that is seen before it counts as reached, and how often that is looked at, in ms. */
const SEEN = 1_000;
const LOOK = 250;

/**
 * The first target above what the chat shows, followed as it scrolls and rows come and go; one that stood in sight for a
 * moment is `reach`ed: not one the chat passed on its way, nor one that came while nobody looked.
 */
function useFirstAbove(
	session: SessionId,
	main: ConversationKey,
	targets: readonly Target[],
	reach: (target: Target) => void,
): Target | undefined {
	const [first, setFirst] = useState<Target>();
	const reached = useRef(reach);
	reached.current = reach;
	useEffect(() => {
		let frame = 0;
		const look = () => {
			frame = 0;
			const scroller = scrollerOf(session, main);
			setFirst(scroller === null ? undefined : targets.find((target) => isAbove(scroller, target)));
		};
		const soon = () => {
			if (frame === 0) frame = requestAnimationFrame(look);
		};
		const chat = document.querySelector(`[data-coding-session="${session}"]`) ?? document.body;
		const rows = new MutationObserver(soon);
		rows.observe(chat, { childList: true, subtree: true });
		chat.addEventListener("scroll", soon, { capture: true, passive: true });
		window.addEventListener("resize", soon);
		look();
		const since = new Map<Target, number>();
		const seen = setInterval(() => {
			const scroller = scrollerOf(session, main);
			for (const target of targets) {
				if (scroller === null || document.visibilityState !== "visible" || !isShown(scroller, target))
					since.delete(target);
				else if (!since.has(target)) since.set(target, performance.now());
				else if (performance.now() - since.get(target)! >= SEEN) reached.current(target);
			}
		}, LOOK);
		return () => {
			clearInterval(seen);
			cancelAnimationFrame(frame);
			rows.disconnect();
			chat.removeEventListener("scroll", soon, { capture: true });
			window.removeEventListener("resize", soon);
		};
	}, [session, main, targets]);
	return first;
}

/** How long a row the chat glided to stays outlined, in ms. */
const OUTLINED = 1_600;
/** The longest a glide takes, in ms, and the share of the way left it goes in each frame. */
const GLIDING = 1_500;
const PACE = 0.2;
/** What says that the reader moves the chat themselves: the glide leaves it to them. */
const READER = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

/**
 * Glides the list to `place`, which is outlined in `tint` for a moment. The way is measured anew in each frame: the list
 * draws rows above it on the way, which moves it.
 */
function glide(scroller: HTMLElement, place: HTMLElement, tint: string) {
	place.style.setProperty("--ultimate-jumped", tint);
	place.setAttribute("data-ultimate-jumped", "");
	setTimeout(() => place.removeAttribute("data-ultimate-jumped"), OUTLINED);
	const pace = matchMedia("(prefers-reduced-motion: reduce)").matches ? 1 : PACE;
	const until = performance.now() + GLIDING;
	let frame = 0;
	const stop = () => {
		cancelAnimationFrame(frame);
		for (const event of READER) window.removeEventListener(event, stop, true);
	};
	for (const event of READER) window.addEventListener(event, stop, { capture: true, passive: true });
	const step = () => {
		const off = place.getBoundingClientRect().top - scroller.getBoundingClientRect().top - ROOM;
		const before = scroller.scrollTop;
		if (Math.abs(off) >= 1) scroller.scrollTop += Math.sign(off) * Math.max(1, Math.abs(off) * pace);
		// There, at the list's end or top, or out of time.
		if (scroller.scrollTop === before || !place.isConnected || performance.now() > until) return stop();
		frame = requestAnimationFrame(step);
	};
	step();
}

/** The longest Pi Roam may take to load and bring an entry into sight, in ms. */
const ARRIVING = 5_000;
/** Frames in which the list stood still where Pi Roam brought it. */
const STILL = 3;

/**
 * Once Pi Roam brought the chat to an entry it had to load, glides on to the target, which stands at or below it; then, or
 * when that takes too long, `done`.
 */
function arrive(session: SessionId, main: ConversationKey, target: Target, tint: string, done: () => void) {
	const until = performance.now() + ARRIVING;
	let [still, top] = [0, Number.NaN];
	const look = () => {
		const scroller = scrollerOf(session, main);
		const place = scroller && placeOf(scroller, target);
		if (scroller && place) {
			still = scroller.scrollTop === top ? still + 1 : 0;
			top = scroller.scrollTop;
			if (still >= STILL) {
				glide(scroller, place, tint);
				return done();
			}
		}
		if (performance.now() < until) requestAnimationFrame(look);
		else done();
	};
	requestAnimationFrame(look);
}
