// A chat keeps its place as a tab opens beside it or the last one closes, however that happens (a link, a card's Open,
// an agent showing something, the "+"). Pi Roam's pane layout then moves the chat's pane into the body of another group,
// and a moved element loses its scroll: the chat stood at its top, or a frame later back at its end where Pi Roam's list
// followed it. Here every transcript of the session's frame is put back in the frame of the move, before it is painted:
// at its end if it was there, else with the same message at the same height.
import { useEffect, useRef } from "react";

/** Where a transcript stood at its last scroll: the body its pane was in, and its end or its first visible row. */
type Place = {
	readonly body: Element | null | undefined;
	readonly end: boolean;
	readonly row: Element | undefined;
	readonly top: number;
};

/** Within this many pixels of its end a transcript stands at its end, as Pi Roam's list counts it. */
const AT_END = 4;

/** Watches the transcripts in the session frame around it; drawn once per frame, with its share button. */
export function ChatStays() {
	const at = useRef<HTMLSpanElement>(null);
	useEffect(() => {
		// Pi Roam's frame of a session: its chat, its helpers' chats and what stands beside them.
		const frame = at.current?.closest("[data-coding-session]");
		if (frame == null) return;
		const places = new WeakMap<HTMLElement, Place>();
		// Called after the layout and before the paint, also for the size a moved pane has in its new group.
		const sizes = new ResizeObserver((entries) => {
			for (const { target } of entries) {
				const scroller = target as HTMLElement;
				const place = places.get(scroller);
				if (place === undefined || bodyOf(scroller) === place.body) continue;
				putBack(scroller, place);
				places.set(scroller, placeOf(scroller));
			}
		});
		// Scroll events don't bubble: heard on their way down.
		const scrolled = (event: Event) => {
			const scroller = event.target;
			if (!(scroller instanceof HTMLElement) || !scroller.hasAttribute("data-transcript-scroller")) return;
			if (!places.has(scroller)) sizes.observe(scroller);
			places.set(scroller, placeOf(scroller));
		};
		frame.addEventListener("scroll", scrolled, { capture: true, passive: true });
		return () => {
			frame.removeEventListener("scroll", scrolled, { capture: true });
			sizes.disconnect();
		};
	}, []);
	return <span hidden ref={at} />;
}

/** The group's body holding the pane `scroller` is in; none on a phone, whose tabs aren't panes. */
const bodyOf = (scroller: HTMLElement) => scroller.closest("[data-pane-element]")?.parentElement;

/** Where the scroll position is at the end: 0 where Pi Roam's list stands on its end (`data-reversed`, Safari before 27). */
const endOf = (scroller: HTMLElement) =>
	scroller.dataset.reversed === undefined ? scroller.scrollHeight - scroller.clientHeight : 0;

function placeOf(scroller: HTMLElement): Place {
	const body = bodyOf(scroller);
	if (endOf(scroller) - scroller.scrollTop <= AT_END) return { body, end: true, row: undefined, top: 0 };
	// The rows are the children of the scroller's content, in order: the first one whose bottom is below the view's top.
	const rows = scroller.firstElementChild?.children ?? [];
	const view = scroller.getBoundingClientRect().top;
	let low = 0;
	let high = rows.length;
	while (low < high) {
		const middle = (low + high) >> 1;
		if (rows[middle]!.getBoundingClientRect().bottom <= view) low = middle + 1;
		else high = middle;
	}
	const row = rows[low];
	return { body, end: false, row, top: row === undefined ? 0 : row.getBoundingClientRect().top - view };
}

function putBack(scroller: HTMLElement, { end, row, top }: Place): void {
	if (end) scroller.scrollTop = endOf(scroller);
	else if (row?.isConnected === true)
		scroller.scrollTop += row.getBoundingClientRect().top - scroller.getBoundingClientRect().top - top;
}
