// In a session's frame, a plain press on a link to a thing (in an answer, a question, a to-do, any card) opens it in a tab
// beside the chat, as the card "Showed something" does, or shows its tab already open; the chat stays. Pi Roam would
// leave the chat for the thing's own page, or open it in a new browser tab.
import { useLinkHref } from "@earendil-works/pi-roam/v1/web";
import { useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useRef } from "react";
import { pressedThing } from "../shared/thing-links.ts";

/** Takes the presses in the session frame around it; drawn once per frame, with its share button. */
export function ThingsBeside() {
	const side = useSessionSide();
	const root = useLinkHref()("/");
	const at = useRef<HTMLSpanElement>(null);
	useEffect(() => {
		// Pi Roam's frame of a session: its chat and what stands beside it. Its listener comes before the page's own.
		const frame = at.current?.closest("[data-coding-session]");
		if (side === undefined || frame == null) return;
		const press = (event: Event) => {
			const pressed = pressedThing(event as MouseEvent, root);
			if (pressed === undefined) return;
			event.preventDefault();
			const { link } = pressed;
			const top = link.getBoundingClientRect().top;
			side.open(pressed.thing);
			requestAnimationFrame(() => stay(link, top));
		};
		frame.addEventListener("click", press);
		return () => frame.removeEventListener("click", press);
	}, [side, root]);
	return <span hidden ref={at} />;
}

/**
 * Scrolls the chat back to where `link` stood (`top`, from the window's top). The first tab beside the chat moves the chat
 * into a split, and a moved element loses its scroll: Pi Roam's chat starts at its top again unless it was at its end.
 */
function stay(link: HTMLElement, top: number): void {
	// On a phone the chat is a tab of its own, out of sight now.
	if (link.getClientRects().length === 0) return;
	let scroller = link.parentElement;
	while (scroller !== null && !/auto|scroll/.test(getComputedStyle(scroller).overflowY))
		scroller = scroller.parentElement;
	if (scroller !== null) scroller.scrollTop += link.getBoundingClientRect().top - top;
}
