// A row of the transcript whose content changes is laid out whole once more, wherever it is, before the browser may skip it again.
//
// Pi Roam's list skips rows out of sight (`content-visibility: auto`), as we do the steps of a run. Text replaced in a skipped
// row, as when a code block gets its colours, isn't laid out anew; Chromium (seen in 159) then reads for its accessibility tree
// where the old text was, a check of its own fails, and the tab crashes. Not skipping at all would end that too, but in a long
// chat with much code each typed letter then takes several times as long.
import { useEffect } from "react";

const CHANGED = "data-ultimate-changed";

export function ChangedRows() {
	useEffect(() => {
		const changed = new Set<Element>();
		let frame = 0;
		/** Two frames on, as Pi Roam does with a new row: only then the first one has laid it out. */
		const release = () => {
			frame = requestAnimationFrame(() => {
				frame = requestAnimationFrame(() => {
					frame = 0;
					for (const row of changed) row.removeAttribute(CHANGED);
					changed.clear();
				});
			});
		};
		// Called before the browser draws the change, and so before it reads the page for the accessibility tree.
		const rows = new MutationObserver((changes) => {
			for (const { target } of changes) {
				const row = (target instanceof Element ? target : target.parentElement)?.closest("[data-row-key]");
				if (!row || changed.has(row)) continue;
				changed.add(row);
				row.setAttribute(CHANGED, "");
			}
			if (changed.size === 0) return;
			cancelAnimationFrame(frame);
			release();
		});
		rows.observe(document.body, { characterData: true, childList: true, subtree: true });
		return () => {
			rows.disconnect();
			cancelAnimationFrame(frame);
			for (const row of changed) row.removeAttribute(CHANGED);
		};
	}, []);
	return null;
}
