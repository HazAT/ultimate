// Pi Roam's Changes pane shows every file unfolded and has no setting for it. Here each file starts as its one line: the
// chevron of a file nobody unfolded is pressed as soon as it stands in the page, before the browser paints it, so its diff is
// neither seen nor read. Found by the pane's `data-vcs-…` names: where one of them changes, the pane is as before.

const HEAD = "[data-vcs-file] > header";
const CHEVRON = `${HEAD} > button[aria-expanded]`;

/**
 * The files of a pane somebody pressed, or that were folded here: the pane keeps what it was told of those. Kept on the
 * element, not here: it outlives a load of this plugin, and what the reader unfolded stays so.
 */
const TOLD = Symbol.for("ultimate.branches.told");
type Pane = Element & { [TOLD]?: Set<string> };

const pathAt = (within: Element) => within.closest<HTMLElement>("[data-vcs-file]")?.dataset.vcsFile;

/** Folds the files of the Changes pane `pane`, now and as they come, until the returned function is called. */
export function startFolded(pane: Pane): () => void {
	const told = pane[TOLD] ?? new Set();
	pane[TOLD] = told;
	const fold = () => {
		for (const chevron of pane.querySelectorAll<HTMLButtonElement>(`${CHEVRON}[aria-expanded="true"]:enabled`)) {
			const path = pathAt(chevron);
			if (path === undefined || told.has(path)) continue;
			told.add(path);
			chevron.click();
		}
	};
	// Before the pane hears of it: a file picked in its list comes unfolded.
	const pressed = ({ target }: Event) => {
		const at = target as Element;
		const picked = at.closest<HTMLElement>("[data-vcs-tree-file]")?.dataset.vcsTreeFile;
		if (picked !== undefined) told.add(picked);
		const chevron = at.closest<HTMLButtonElement>(CHEVRON);
		if (chevron === null) return;
		told.add(pathAt(chevron) as string);
		// A viewed file's chevron takes back Viewed, which was all it took while files were unfolded from the start.
		if (chevron.parentElement?.querySelector<HTMLInputElement>("[data-vcs-viewed]")?.checked)
			requestAnimationFrame(() => {
				if (chevron.ariaExpanded === "false") chevron.click();
			});
	};
	// The whole line is the chevron's, but for what does something else.
	const onLine = ({ target }: Event) => {
		const head = (target as Element).closest(HEAD);
		if (head !== null && (target as Element).closest("button, label") === null)
			head.querySelector<HTMLButtonElement>(":scope > button[aria-expanded]")?.click();
	};
	const observer = new MutationObserver(fold);
	observer.observe(pane, { attributeFilter: ["aria-expanded", "disabled"], childList: true, subtree: true });
	pane.addEventListener("click", pressed, true);
	pane.addEventListener("click", onLine);
	pane.toggleAttribute("data-ultimate-folds", true);
	fold();
	return () => {
		observer.disconnect();
		pane.removeEventListener("click", pressed, true);
		pane.removeEventListener("click", onLine);
		pane.removeAttribute("data-ultimate-folds");
	};
}
