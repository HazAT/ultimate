// Where the reader is in the conversation, by Pi Roam's attributes on it. Without them nothing moves by itself.

/** Within this many pixels of its end the list counts as at it. */
const AT_END = 4;

/** The conversation on screen: a hidden tab may hold another one. */
function scrollerShown(): HTMLElement | undefined {
	const all = document.querySelectorAll<HTMLElement>("[data-transcript-scroller]");
	return [...all].find((each) => each.clientHeight > 0);
}

/** From the end; Safari's list counts its position from there, in negative numbers. */
function toEnd(scroller: HTMLElement): number {
	const { scrollTop, scrollHeight, clientHeight } = scroller;
	return scroller.hasAttribute("data-reversed") ? -scrollTop : scrollHeight - clientHeight - scrollTop;
}

/** The list's own button to its end: shown while the list doesn't follow it. */
function endButton(scroller: HTMLElement): HTMLElement | null | undefined {
	return scroller.parentElement?.querySelector<HTMLElement>("[data-transcript-to-end]");
}

/** At its end; also a line above it, while an answer grew and the list has not caught up yet. */
function isAtEnd(scroller: HTMLElement): boolean {
	return toEnd(scroller) <= AT_END || endButton(scroller)?.hasAttribute("data-shown") === false;
}

/** Notes what is on screen; the answer puts it there again: the text where it was, at the end the end. */
function placeOf(scroller: HTMLElement): () => void {
	if (isAtEnd(scroller)) return () => goToEnd(scroller);
	const { top, bottom } = scroller.getBoundingClientRect();
	const rows = [...scroller.querySelectorAll("[data-row-key]")]
		.map((row) => ({ row, box: row.getBoundingClientRect() }))
		.filter(({ box }) => box.height > 0 && box.bottom > top && box.top < bottom);
	return () => {
		// A row may have been hidden meanwhile: the next one then.
		for (const { row, box } of rows) {
			const now = row.getBoundingClientRect();
			if (now.height === 0) continue;
			const moved = now.top - box.top;
			if (Math.abs(moved) >= 1) scroller.scrollTop += moved;
			return;
		}
	};
}

/** Makes `change` with what is on screen staying where it is. */
export function keepPlace(change: () => void): void {
	const scroller = scrollerShown();
	const putBack = scroller && placeOf(scroller);
	change();
	putBack?.();
}

const HELD_MS = 500;
const PERSON = ["pointerdown", "touchstart", "wheel", "keydown"] as const;

/**
 * Keeps what is on screen for a moment. Leaving reader mode goes back in the page's history, and Pi Roam then puts every
 * scroller where it was at that entry: where the person started to read, not where they got to. The scroller carries Pi
 * Roam's own mark for that meanwhile, so the list neither follows its end nor corrects its place.
 */
export function holdPlace(): void {
	const scroller = scrollerShown();
	if (scroller === undefined) return;
	const putBack = placeOf(scroller);
	const until = performance.now() + HELD_MS;
	const acted = new AbortController();
	for (const type of PERSON)
		window.addEventListener(type, () => acted.abort(), { capture: true, passive: true, signal: acted.signal });
	const hold = () => {
		if (acted.signal.aborted) return;
		if (!scroller.isConnected || performance.now() > until) {
			acted.abort();
			return;
		}
		if (scroller.dataset.restoring !== "") scroller.dataset.restoring = "";
		putBack();
		requestAnimationFrame(hold);
	};
	acted.signal.addEventListener("abort", () => {
		// Without the mark the list asks once more whether it stands at its end.
		putBack();
		delete scroller.dataset.restoring;
	});
	requestAnimationFrame(hold);
}

function goToEnd(scroller: HTMLElement): void {
	scroller.scrollTop = scroller.hasAttribute("data-reversed") ? 0 : scroller.scrollHeight;
}

/** Brings the conversation's `entry` into view, or its end where that entry isn't drawn. */
export function showEntry(entry: string | undefined): void {
	const scroller = scrollerShown();
	if (scroller === undefined) return;
	const row = entry === undefined ? null : scroller.querySelector(`[data-scroll-anchor="entry:${CSS.escape(entry)}"]`);
	// The list's own button there: the list then follows its end again, as after a press on it.
	if (row === null) endButton(scroller)?.querySelector("button")?.click();
	else row.scrollIntoView({ block: "center" });
}
