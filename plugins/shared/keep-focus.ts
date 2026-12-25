// Pi Roam draws the whole page anew when plugins are applied, and the focus goes with it: whoever was writing in a field
// went on into the message box, or into nothing. This gives the field its focus and caret back.
import { type PageSlot, slotOf, useHost } from "@earendil-works/pi-roam/v1/web";
import { useLayoutEffect } from "react";

/** The field of its part that had the focus as it went, by its place among them, and when. */
export type Focused = {
	readonly field: number;
	readonly start: number;
	readonly end: number;
	readonly at: number;
} | null;

/** A part drawn anew is back at once; one that comes later was opened again. */
const AT_ONCE = 3_000;

const fieldsOf = (root: HTMLElement) => [
	...root.querySelectorAll<HTMLElement>("textarea, [contenteditable=true][role=textbox]"),
];

/** `slot`: the plugin's own, not stored; `part`: what `root` shows. */
export function useKeepFocus(slot: PageSlot<Focused>, part: string, root: HTMLElement | null): void {
	const kept = slotOf(useHost(), slot, part);
	useLayoutEffect(() => {
		if (root === null) return;
		const was = kept.read();
		kept.set(null);
		if (was !== null && Date.now() - was.at < AT_ONCE) {
			const field = fieldsOf(root)[was.field];
			field?.focus({ preventScroll: true });
			if (field instanceof HTMLTextAreaElement) field.setSelectionRange(was.start, was.end);
			// One with chips in it gets the caret at its end.
			else if (field !== undefined) {
				getSelection()?.selectAllChildren(field);
				getSelection()?.collapseToEnd();
			}
		}
		return () => {
			const at = fieldsOf(root).indexOf(document.activeElement as HTMLElement);
			const field = fieldsOf(root)[at];
			if (field === undefined) return;
			const [start, end] =
				field instanceof HTMLTextAreaElement ? [field.selectionStart, field.selectionEnd] : [0, 0];
			kept.set({ field: at, start, end, at: Date.now() });
		};
	}, [kept, root]);
}
