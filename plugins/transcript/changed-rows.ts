// A row of the transcript, or a step of a run, that changes while the browser skips it is laid out whole once more before it may be
// skipped again.
//
// Pi Roam's list skips rows out of sight (`content-visibility: auto`), as we do the steps of a run. Text replaced in a skipped
// row, as when a code block gets its colours, isn't laid out anew; Chromium (seen in 159) then reads for its accessibility tree
// where the old text was, a check of its own fails, and the tab crashes. Not skipping at all would end that too, but in a long
// chat with much code each typed letter then takes several times as long.
//
// Only what is skipped, and none of its neighbours: `content-visibility` also decides whether an element's text and lines stand
// on whole pixels. Switched on a row in sight, everything in it moves by a part of a pixel and back, which one sees as a
// flicker wherever rows lie between two pixels, as in a zoomed page.
import { useEffect } from "react";

const CHANGED = "data-ultimate-changed";
/** What the browser may skip: a row, and in it a run's step. */
const SKIPPABLE = "[data-row-key], [data-ultimate-step]";
/** Asked of its first child: an element that skips what is in it is itself still drawn. */
const isSkipped = (part: Element) => part.firstElementChild?.checkVisibility({ contentVisibilityAuto: true }) === false;

export function ChangedRows() {
	useEffect(() => {
		const changed = new Set<Element>();
		let frame = 0;
		/** Two frames on, as Pi Roam does with a new row: only then the first one has laid it out. */
		const release = () => {
			frame = requestAnimationFrame(() => {
				frame = requestAnimationFrame(() => {
					frame = 0;
					for (const part of changed) part.removeAttribute(CHANGED);
					changed.clear();
				});
			});
		};
		// Called before the browser draws the change, and so before it reads the page for the accessibility tree.
		const watching = new MutationObserver((changes) => {
			for (const { target } of changes) {
				let part = (target instanceof Element ? target : target.parentElement)?.closest(SKIPPABLE);
				while (part && !changed.has(part) && isSkipped(part)) {
					changed.add(part);
					part.setAttribute(CHANGED, "");
					part = part.parentElement?.closest(SKIPPABLE);
				}
			}
			if (changed.size === 0) return;
			cancelAnimationFrame(frame);
			release();
		});
		watching.observe(document.body, { characterData: true, childList: true, subtree: true });
		return () => {
			watching.disconnect();
			cancelAnimationFrame(frame);
			for (const part of changed) part.removeAttribute(CHANGED);
		};
	}, []);
	return null;
}
