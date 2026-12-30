// Which project in the sidebar is unfolded, and their order. The one the page is in is unfolded and stands first, the others by when
// somebody last wrote or an agent last answered there. Both change only when the page goes to another project: sorted live they would
// move all day. Then the one before folds while the new one unfolds and everything glides to its new place, and the sidebar is scrolled
// up, so that the eye can follow the row that was pressed. Who doesn't want the order to change turns that off in their settings: then
// all stand by name, and the pressed row stays where it is.
import { nul, union, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { MyPreferences, readPreferenceValue } from "@earendil-works/pi-roam/v1/preferences";
import { useHeld, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { shellPlugin } from "./plugin.ts";
import { OnTop } from "./preferences.ts";

/** The project this person was in last on this device: it stays unfolded on a page of no project. */
const LastProject = shellPlugin.pageSlot<WorkspaceId | null>("last-project", {
	initial: null,
	stored: { version: 1, schema: union([WorkspaceId, nul()]) },
});

/** How long the way takes, in ms, and how long a press in the sidebar counts for nothing: a double click's second one would hit another row. */
const WAY = 500;
const EASED = { duration: WAY, easing: "cubic-bezier(0.3, 0, 0.1, 1)" };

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
	readonly foldOf: (project: WorkspaceId) => Fold;
	/** Folds or unfolds one by hand, until the page goes to another project. */
	readonly turn: (project: WorkspaceId) => void;
};
/** `closing`: it is folded, and what it showed is drawn until everything stands in its place. */
export type Fold = "open" | "closing" | "folded";
type Order = {
	/** The project the page is in, or was in last. */
	readonly current: WorkspaceId | undefined;
	readonly ids: readonly WorkspaceId[];
	/** Those a person folded or unfolded by hand since. */
	readonly turned: readonly WorkspaceId[];
	readonly closing: readonly WorkspaceId[];
};

const isOpen = ({ current, turned }: Order, project: WorkspaceId) => (project === current) !== turned.includes(project);

/**
 * The `projects` in their order and which of them are unfolded; no order until what they go by is known of all, so that none
 * moves while the page loads. On a page of no project they stay as they are, after a reload too. None are named where they stand by name.
 */
export function useOrder(
	projects: ReadonlyMap<WorkspaceId, Activity> | undefined,
	rail: RefObject<HTMLElement | null>,
): Placed {
	const on = useChoice();
	const [order, setOrder] = useState<Order>();
	const { project: here, shown } = useHere(projects);
	const [last, setLast] = usePageSlot(LastProject);
	useEffect(() => {
		if (here !== undefined) setLast(here);
	}, [here, setLast]);
	const returned = useReturned();
	/** Where everything stood before the last change; none where nothing glides. */
	const before = useRef<Places>(undefined);
	const running = useRef<readonly Animation[]>([]);

	useLayoutEffect(() => {
		if (on === undefined || projects === undefined) return;
		if (order !== undefined && (here === undefined || here === order.current)) return;
		const glides =
			order !== undefined && !returned.current && !matchMedia("(prefers-reduced-motion: reduce)").matches;
		if (order !== undefined && rail.current !== null) before.current = placesOf(rail.current);
		const newest = [...projects].sort(([, a], [, b]) => b.at - a.at).map(([project]) => project);
		const current = here ?? newest.find((each) => each === last);
		setOrder({
			current,
			ids: current ? [current, ...newest.filter((each) => each !== current)] : newest,
			turned: [],
			closing: glides ? newest.filter((each) => each !== current && isOpen(order, each)) : [],
		});
	}, [on, projects, here, last, order, rail, returned]);

	const current = order?.current;
	// biome-ignore lint/correctness/useExhaustiveDependencies: once per project the page goes to.
	useLayoutEffect(() => {
		const from = before.current;
		const nav = rail.current;
		before.current = undefined;
		if (from === undefined || nav === null) return;
		for (const each of running.current) each.cancel();
		running.current = [];
		if (on) scrollUp(nav, shown);
		else keepInPlace(nav, from);
		if (returned.current) return;
		if (!matchMedia("(prefers-reduced-motion: reduce)").matches) running.current = glide(nav, from);
		const pressable = unpressed(nav);
		const done = setTimeout(() => setOrder((now) => now && { ...now, closing: [] }), WAY);
		return () => {
			pressable();
			clearTimeout(done);
		};
	}, [current]);
	const turn = useCallback(
		(project: WorkspaceId) =>
			setOrder(
				(now) =>
					now && {
						...now,
						turned: now.turned.includes(project)
							? now.turned.filter((each) => each !== project)
							: [...now.turned, project],
					},
			),
		[],
	);
	return {
		ids: on === false && order ? BY_NAME : order?.ids,
		here,
		foldOf: (project) =>
			order && isOpen(order, project) ? "open" : order?.closing.includes(project) ? "closing" : "folded",
		turn,
	};
}

const HERE = "[data-ultimate-here]";

/** Has everything glide from where it stood (`from`): a project that unfolds comes out of its name's row, one that folds goes back into it. */
const glide = (rail: HTMLElement, from: Places): readonly Animation[] =>
	[...placesOf(rail)].flatMap(([part, { top, height }]) => {
		const was = from.get(part) ?? { top, height };
		const isClosing = part.querySelector(":scope > [data-ultimate-closing]") !== null;
		const grows = part.matches(HERE) && was.height < height;
		// What is below its box now is drawn, too.
		const bottom = grows ? `calc(100% - ${was.height}px)` : `${height - was.height}px`;
		return [
			...(was.top === top
				? []
				: [part.animate([{ transform: `translateY(${was.top - top}px)` }, { transform: "none" }], EASED)]),
			...(grows || isClosing
				? [part.animate([{ clipPath: `inset(0 0 ${bottom} 0)` }, { clipPath: "inset(0)" }], EASED)]
				: []),
		];
	});

/** Scrolls so that the name that was pressed stays under the pointer, as far as the sidebar reaches. */
function keepInPlace(rail: HTMLElement, from: Places): void {
	const project = rail.querySelector(HERE);
	const scroller = rail.closest("[data-coding-rail-scroll]");
	const top = project && from.get(project)?.top;
	if (project === null || scroller === null || top == null) return;
	scroller.scrollTop += project.getBoundingClientRect().top - top;
}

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

type Places = ReadonlyMap<Element, { readonly top: number; readonly height: number }>;

/** The sidebar's parts from top to bottom, each project and each group's row one of its own, and where they are in the window. */
const placesOf = (rail: HTMLElement): Places =>
	new Map(
		partsOf(rail).map((part) => {
			const { top, height } = part.getBoundingClientRect();
			return [part, { top, height }];
		}),
	);

/** What stands in `parent`: a part that holds projects or groups, as a group does, is what it holds. */
const partsOf = (parent: Element): Element[] =>
	[...parent.children].flatMap((part) =>
		part.querySelector(":scope > :is([data-ultimate-project], [data-ultimate-group])") ? partsOf(part) : [part],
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
