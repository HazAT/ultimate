// The keys of the card that takes them: the newest open question on the page that its reader may answer.
import { useEffect, useRef, useSyncExternalStore } from "react";

type Card = { readonly ask: string; readonly root: HTMLElement };

const cards: Card[] = [];
const listeners = new Set<() => void>();
const changed = () => {
	for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
	listeners.add(listener);
	return () => void listeners.delete(listener);
};
/** Ids grow with time; of one question shown twice, the card opened last. */
const newest = () =>
	cards.reduce<Card | undefined>((best, card) => (best && best.ask > card.ask ? best : card), undefined);

const FIELDS = "input, textarea, select, [contenteditable]:not([contenteditable=false]), [role=textbox]";
const typesIn = (element: Element | null) => element?.closest(FIELDS) ?? null;

/**
 * Whether `root` may take a key now: not while the focus is on a link, a button or a field elsewhere, or a dialog that
 * doesn't hold it is open.
 */
function reachable(root: HTMLElement): boolean {
	const dialogs = document.querySelectorAll('[role="dialog"], [role="menu"], [role="listbox"]');
	for (const dialog of dialogs) if (!dialog.contains(root) && dialog.checkVisibility()) return false;
	const focused = document.activeElement;
	if (focused === null || focused === document.body || root.contains(focused)) return true;
	return focused.closest("a, button, [data-ask-card]") === null;
}

export type OnKey = (key: string, event: KeyboardEvent, typing: boolean) => boolean;

/**
 * Gives card `ask` the page's keys while `on`; answers whether it has them now. `onKey` answers whether it took the key;
 * `typing`: the focus is in a field outside the card's own, where only Escape is asked about.
 */
export function useCardKeys(ask: string, root: HTMLElement | null, on: boolean, onKey: OnKey): boolean {
	const latest = useRef(onKey);
	latest.current = onKey;
	useEffect(() => {
		if (!on || root === null) return;
		const card = { ask, root };
		cards.push(card);
		changed();
		const listen = (event: KeyboardEvent) => {
			// A browser that fills in a field sends a keydown without a key.
			if (!event.key || event.defaultPrevented || event.isComposing) return;
			if (event.metaKey || event.ctrlKey || event.altKey) return;
			// Marks everything as read (`ultimate.unread`).
			if (event.key === "Escape" && event.shiftKey) return;
			if (newest() !== card || !reachable(root)) return;
			const field = typesIn(document.activeElement);
			// The card's fields answer for their own keys.
			if (field !== null && (root.contains(field) || event.key !== "Escape")) return;
			// A button of the card is pressed by these.
			if (["Enter", " "].includes(event.key) && !event.shiftKey && document.activeElement?.closest("button")) return;
			if (latest.current(event.key.length === 1 ? event.key.toLowerCase() : event.key, event, field !== null))
				event.preventDefault();
		};
		// Before Pi Roam's own dispatcher, which listens on the window.
		document.addEventListener("keydown", listen);
		return () => {
			document.removeEventListener("keydown", listen);
			cards.splice(cards.indexOf(card), 1);
			changed();
		};
	}, [ask, root, on]);
	return useSyncExternalStore(subscribe, () => on && root !== null && newest()?.root === root);
}
