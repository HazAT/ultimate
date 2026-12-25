// Folding in a transcript without moving what was pressed.
import type { MouseEvent } from "react";
import { flushSync } from "react-dom";

/**
 * Folds or unfolds by `change` with the pressed head staying where it is. A transcript at its end follows that end, which
 * would push the head out of view: it is told what it hears from a reader who scrolls up, or who is back at the end.
 */
export function inPlace({ currentTarget, isTrusted }: MouseEvent<HTMLElement>, change: () => void) {
	// Pi Roam presses it itself to show what a search found, and holds the place then.
	if (isTrusted) hold(currentTarget, change);
	else change();
}

/** The same for what an unfolded `Section` shows only once it is read; `inside` is the first element in it. */
export function fillInPlace(inside: HTMLElement | null, change: () => void) {
	const head = inside?.parentElement?.previousElementSibling;
	if (head instanceof HTMLElement) hold(head, change);
	else change();
}

function hold(head: HTMLElement, change: () => void) {
	const scroller = head.closest("[data-transcript-scroller]");
	const top = head.getBoundingClientRect().top;
	flushSync(change);
	if (scroller === null) return;
	const opened = head.ariaExpanded === "true";
	if (opened) scroller.dispatchEvent(new WheelEvent("wheel", { deltaY: -1 }));
	const moved = head.getBoundingClientRect().top - top;
	if (moved !== 0) scroller.scrollTop += moved;
	if (opened) return;
	head.scrollIntoView({ block: "nearest" });
	window.dispatchEvent(new PointerEvent("pointerup"));
}
