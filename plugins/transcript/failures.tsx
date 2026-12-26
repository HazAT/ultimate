// A failed answer, told once and as a sentence. Pi Roam draws a notice for each try that failed and one for the run that
// ended with it, all with the provider's words as they came, and offers no part for them. So its notices are found on the
// page: the first of those that say the same stays, with our words in place of its detail (`transcript.css` hides that and
// the others). Where a name here changes, or this fails, Pi Roam's own show.
import { createPortal, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { failureWords } from "../shared/failure.ts";
import { Failure } from "../shared/failure.tsx";
import { messages } from "./messages.ts";

/** Rows of an answer that failed (`fail:<entry>`) and of a run that ended without one (`rf:<task>`): `rows.ts` there. */
const ROWS = '[data-row-key^="fail:"], [data-row-key^="rf:"]';

/** Whether rows came or went, or something in a failure's: not so with each word of an answer. */
const concernsRows = ({ target, addedNodes, removedNodes }: MutationRecord) =>
	(target as Element).closest(ROWS) !== null ||
	[...addedNodes, ...removedNodes].some(
		(node) =>
			node instanceof Element && (node.matches("[data-row-key]") || node.querySelector("[data-row-key]") !== null),
	);

type Told = {
	readonly row: Element;
	/** Pi Roam's element with the provider's words. */
	readonly detail: Element;
	readonly raw: string[];
	tries: number;
};

/** What the page tells of failures now, each once; `twice` are the rows that say one of them again. */
function failures(): { readonly told: readonly Told[]; readonly twice: ReadonlySet<Element> } {
	const told: Told[] = [];
	const twice = new Set<Element>();
	let before: Element | undefined;
	for (const row of document.querySelectorAll(ROWS)) {
		// Its sign, its title, a button where there is a way out, its detail.
		const parts = row.querySelector("[data-notice]")?.querySelectorAll(":scope > :not([data-ultimate-failure])");
		const detail = parts === undefined || parts.length < 3 ? undefined : parts[parts.length - 1];
		const raw = detail?.textContent?.trim();
		if (!detail || !raw) continue;
		const last = told.at(-1);
		const isRun = row.matches('[data-row-key^="rf:"]');
		// A run ends with its last answer's failure, whatever card came between; tries follow each other.
		const follows = isRun ? last?.row.parentElement === row.parentElement : row.previousElementSibling === before;
		if (last !== undefined && follows && failureWords(last.raw[0]!) === failureWords(raw)) {
			twice.add(row);
			if (!last.raw.includes(raw)) last.raw.push(raw);
			if (!isRun) last.tries++;
		} else told.push({ row, detail, raw: [raw], tries: 1 });
		before = row;
	}
	return { told, twice };
}

type Shown = Pick<Told, "raw" | "tries"> & { readonly place: Element; readonly id: string };
/** Of a place: one conversation may stand in two panes, with the same rows. */
let ids = 0;

const same = (a: readonly Shown[], b: readonly Shown[]) =>
	a.length === b.length &&
	a.every(({ id, raw, tries }, at) => {
		const other = b[at]!;
		return id === other.id && tries === other.tries && raw.length === other.raw.length;
	});

export function Failures() {
	const [shown, setShown] = useState<readonly Shown[]>([]);
	useEffect(() => {
		const places = new Map<Element, Pick<Shown, "id" | "place">>();
		let marked: ReadonlySet<Element> = new Set();
		let drawn: readonly Shown[] = [];
		let gone = false;
		const look = () => {
			if (gone) return;
			const { told, twice } = failures();
			for (const row of marked) if (!twice.has(row)) row.removeAttribute("data-ultimate-told");
			for (const row of twice) row.setAttribute("data-ultimate-told", "");
			marked = twice;
			const now = told.map(({ detail, raw, tries }): Shown => {
				let at = places.get(detail);
				if (at === undefined) {
					const place = document.createElement("div");
					place.setAttribute("data-ultimate-failure", "");
					detail.after(place);
					at = { id: String(ids++), place };
					places.set(detail, at);
				}
				return { ...at, raw, tries };
			});
			for (const [detail, { place }] of places)
				if (!now.some((each) => each.place === place)) {
					place.remove();
					places.delete(detail);
				}
			if (same(now, drawn)) return;
			drawn = now;
			// Before the browser paints Pi Roam's.
			flushSync(() => setShown(now));
			// The chat is shorter now, and one at its end moved up with it. Its list has to hear of that at once: by the
			// browser's own event the message box may have come, and then the list takes it for the reader leaving the end.
			for (const list of document.querySelectorAll("[data-transcript-scroller]"))
				list.dispatchEvent(new Event("scroll"));
		};
		const rows = new MutationObserver((changes) => {
			if (changes.some(concernsRows)) look();
		});
		rows.observe(document.body, { childList: true, subtree: true });
		queueMicrotask(look);
		return () => {
			gone = true;
			rows.disconnect();
			for (const row of marked) row.removeAttribute("data-ultimate-told");
			for (const { place } of places.values()) place.remove();
		};
	}, []);
	return shown.map(({ id, place, raw, tries }) => createPortal(<Words raw={raw} tries={tries} />, place, id));
}

function Words({ raw, tries }: Pick<Shown, "raw" | "tries">) {
	const { t } = useMessages(messages);
	return <Failure note={tries === 1 ? "" : t("tries", tries)} raw={raw} />;
}
