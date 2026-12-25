// Keeps the sidebar's rows where they are while somebody is about to press one: with the pointer or a finger there until
// it left or rested, with the keyboard's focus there until that moved on. Words and marks go on changing meanwhile.
import { createContext, type RefObject, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";

/** How long a pointer at rest keeps the rows, in ms. */
const REST = 5_000;
/** How long the rows are free after a person changed them here, in ms: what they opened or brought back has to show. */
const FREE = 3_000;
/** What changes them: a project's fold, a row's menu, the Archive. */
const CHANGES = "[data-coding-fold], [role='menuitem'], [data-coding-archive]";

/** Whether the rows stay where they are now. */
export const Still = createContext(false);

/** Whether somebody is about to press something in `area`. */
export function useBusyHands(area: RefObject<HTMLElement | null>): boolean {
	const [busy, setBusy] = useState(false);
	useEffect(() => {
		const element = area.current;
		if (element === null) return;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const focused = () => element.querySelector(":focus-visible") !== null;
		let freeUntil = 0;
		const isFree = () => Date.now() < freeUntil;
		// While the rows are free, the timer is the one that ends that.
		const release = () => {
			if (isFree()) return;
			clearTimeout(timer);
			if (!focused()) setBusy(false);
		};
		const rest = () => {
			if (isFree()) return;
			clearTimeout(timer);
			timer = setTimeout(release, REST);
		};
		const here = () => {
			if (isFree()) return;
			rest();
			setBusy(true);
		};
		const changed = ({ target }: MouseEvent) => {
			if (!(target instanceof Element && target.closest(CHANGES))) return;
			clearTimeout(timer);
			freeUntil = Date.now() + FREE;
			setBusy(false);
			timer = setTimeout(focus, FREE + 1);
		};
		const left = (event: PointerEvent) => {
			// A finger leaves with every lift. A row's open menu hangs on the row.
			if (event.pointerType === "mouse" && element.querySelector("[data-popup-open]") === null) release();
		};
		const typed = (event: KeyboardEvent) => {
			if (!(event.target instanceof Node && element.contains(event.target))) release();
		};
		const focus = () => {
			if (!isFree() && focused()) setBusy(true);
		};
		// The next element has the focus only after this event.
		const blur = () => setTimeout(() => (element.matches(":hover") ? rest() : release()));
		element.addEventListener("pointermove", here);
		element.addEventListener("pointerdown", here);
		element.addEventListener("pointerleave", left);
		element.addEventListener("focusin", focus);
		element.addEventListener("focusout", blur);
		window.addEventListener("keydown", typed);
		// Before the menu that was pressed is gone.
		window.addEventListener("click", changed, true);
		return () => {
			clearTimeout(timer);
			element.removeEventListener("pointermove", here);
			element.removeEventListener("pointerdown", here);
			element.removeEventListener("pointerleave", left);
			element.removeEventListener("focusin", focus);
			element.removeEventListener("focusout", blur);
			window.removeEventListener("keydown", typed);
			window.removeEventListener("click", changed, true);
		};
	}, [area]);
	return busy;
}

/** `now`; while the rows stay where they are, what it was when that began, or when it was first `ready`. */
export function useStill<T>(now: T, ready = true): { readonly shown: T; readonly still: boolean } {
	const still = useContext(Still);
	const last = useRef<{ readonly value: T; readonly ready: boolean }>({ value: now, ready });
	const held = still && last.current.ready;
	useLayoutEffect(() => {
		if (!held) last.current = { value: now, ready };
	});
	return { shown: held ? last.current.value : now, still: held };
}
