// The order of the projects in the sidebar: the one the page is in stands first, the others by when somebody last wrote or an
// agent last answered there. It changes only when the page goes to another project: sorted live they would move all day. Then
// everything glides to its new place and the sidebar is scrolled up, so that the eye can follow the row that was pressed. Who doesn't want that turns it off in their settings: then all stand by name.
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { MyPreferences, readPreferenceValue } from "@earendil-works/pi-roam/v1/preferences";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import { useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { OnTop } from "./preferences.ts";

/** How long the way takes, in ms, and how long a press in the sidebar counts for nothing: a double click's second one would hit another row. */
const WAY = 500;
const EASED = { duration: WAY, easing: "cubic-bezier(0.3, 0, 0.1, 1)" };

const GREETING = { duration: 1400, iterations: 2, easing: "ease-in-out" };

/** What the order goes by. */
export type Activity = {
	/** When somebody last wrote or an agent last answered there. */
	readonly at: number;
	readonly sessions: readonly WorkspaceId[];
};

/** Where the address leads: to which session or place, and in which of the projects. */
type Here = { readonly project: WorkspaceId | undefined; readonly shown: string | undefined };

/** Read from the address, before the page is drawn: the way begins with the press. */
function useHere(projects: ReadonlyMap<WorkspaceId, Activity> | undefined): Here {
	const route = useRoute();
	// The start screen of a new session counts as the place it will be in.
	const path: readonly string[] =
		route.kind === "target"
			? route.path
			: route.kind === "at"
				? [route.target.workspace]
				: route.kind === "home" && route.piece[0] === "~new"
					? route.piece.slice(1, 2)
					: [];
	const found = [...(projects ?? [])].find(([project, { sessions }]) =>
		path.some((each) => each === project || sessions.some((session) => session === each)),
	);
	return { project: found?.[0], shown: path.at(-1) };
}

const CURRENT = ["current"] as const;
const BY_NAME: readonly WorkspaceId[] = [];

type Placed = {
	readonly ids: readonly WorkspaceId[] | undefined;
	/** The project the page is in. */
	readonly here: WorkspaceId | undefined;
};
type Order = { readonly current: WorkspaceId | undefined; readonly ids: readonly WorkspaceId[] };

/**
 * The `projects` in their order; `undefined` until what they go by is known of all, so that none
 * moves while the page loads. On a page of no project they stay as they are. None are named where they stand by name.
 */
export function useOrder(
	projects: ReadonlyMap<WorkspaceId, Activity> | undefined,
	rail: RefObject<HTMLElement | null>,
): Placed {
	const on = useChoice();
	const [order, setOrder] = useState<Order>();
	const { project: here, shown } = useHere(projects);
	const returned = useReturned();
	/** Where everything stood before the last change; none where nothing glides. */
	const before = useRef<ReadonlyMap<Element, number>>(undefined);
	const running = useRef<readonly Animation[]>([]);

	useLayoutEffect(() => {
		if (on === undefined) return;
		if (!on) return setOrder(undefined);
		if (projects === undefined || (order !== undefined && (here === undefined || here === order.current))) return;
		if (order !== undefined && rail.current !== null) before.current = topsOf(rail.current);
		const newest = [...projects].sort(([, a], [, b]) => b.at - a.at).map(([project]) => project);
		setOrder({ current: here, ids: here ? [here, ...newest.filter((each) => each !== here)] : newest });
	}, [on, projects, here, order, rail]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: once per order.
	useLayoutEffect(() => {
		const from = before.current;
		const nav = rail.current;
		before.current = undefined;
		if (from === undefined || nav === null) return;
		for (const each of running.current) each.cancel();
		running.current = [];
		scrollUp(nav, shown);
		if (returned.current) return;
		if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
			running.current = [...topsOf(nav)]
				.flatMap(([part, top]) => {
					const way = (from.get(part) ?? top) - top;
					return way === 0
						? []
						: [part.animate([{ transform: `translateY(${way}px)` }, { transform: "none" }], EASED)];
				})
				.concat(greeted(nav));
		return unpressed(nav);
	}, [order]);
	return { ids: on === false ? BY_NAME : order?.ids, here };
}

/** Has the name's band of the project on top light up softly, twice, as it arrives. */
const greeted = (rail: HTMLElement): readonly Animation[] =>
	[...rail.querySelectorAll("[data-ultimate-here] > :first-child")].map((band) =>
		band.animate([{}, { backgroundColor: "var(--band-lit)" }, {}], GREETING),
	);

/** Whether this person wants it; `undefined` until that is known, and then the last answer while the connection comes back. */
function useChoice(): boolean | undefined {
	const hold = useHeld(MyPreferences, { key: OnTop.name }, CURRENT);
	const last = useRef<boolean>(undefined);
	const on =
		hold.kind === "ready"
			? readPreferenceValue(OnTop, hold.held.data.current)
			: (last.current ?? (hold.kind === "loading" ? undefined : OnTop.default));
	useLayoutEffect(() => {
		last.current = on;
	});
	return on;
}

/** The sidebar's parts from top to bottom, each project one of its own, and where they are in the window. */
const topsOf = (rail: HTMLElement): ReadonlyMap<Element, number> =>
	new Map(
		[...rail.children]
			.flatMap((part) => (part.querySelector(":scope > [data-ultimate-project]") ? [...part.children] : [part]))
			.map((part) => [part, part.getBoundingClientRect().top]),
	);

/** Scrolls the sidebar up; in a project longer than the window only as far as the row of `shown` stays in sight. */
function scrollUp(rail: HTMLElement, shown: string | undefined): void {
	const scroller = rail.closest("[data-coding-rail-scroll]");
	if (scroller === null) return;
	scroller.scrollTop = 0;
	const row = [...rail.querySelectorAll<HTMLElement>("[data-ultimate-project] [data-coding-row]")]
		.find(({ dataset }) => dataset.codingRow === shown)
		?.closest("[data-ultimate-row]");
	if (row)
		scroller.scrollTop = Math.max(0, row.getBoundingClientRect().bottom - scroller.getBoundingClientRect().bottom);
}

/** Has no press hit a row of `rail` that only just came under the pointer; the keyboard's focus went along with its row. */
function unpressed(rail: HTMLElement): () => void {
	let until = Number.POSITIVE_INFINITY;
	let timer: ReturnType<typeof setTimeout> | undefined;
	// From when it shows: until then a page busy with the next chat still has the old order on the screen.
	const frame = requestAnimationFrame(() => {
		until = performance.now() + WAY;
		timer = setTimeout(() => delete rail.dataset.ultimateMoving, WAY);
	});
	// A press waits as well while the page is busy, so its own time counts.
	const pressed = (event: MouseEvent) => {
		if (event.detail === 0 || event.timeStamp > until) return;
		event.preventDefault();
		event.stopPropagation();
	};
	rail.dataset.ultimateMoving = "";
	rail.addEventListener("click", pressed, true);
	return () => {
		cancelAnimationFrame(frame);
		clearTimeout(timer);
		delete rail.dataset.ultimateMoving;
		rail.removeEventListener("click", pressed, true);
	};
}

/** Whether the page came where it is by Back or Forward: then everything stands in its place at once. */
function useReturned(): RefObject<boolean> {
	const returned = useRef(false);
	useEffect(() => {
		const goes = (event: Event) => {
			const { navigationType } = event as Event & { readonly navigationType: string };
			// A replaced address belongs to the step before it.
			if (navigationType !== "replace") returned.current = navigationType === "traverse";
		};
		const { navigation } = window as { readonly navigation?: EventTarget };
		navigation?.addEventListener("navigate", goes);
		return () => navigation?.removeEventListener("navigate", goes);
	}, []);
	return returned;
}
