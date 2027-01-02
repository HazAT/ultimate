// The order a person gave the project's own apps: dragged with a mouse, with Alt and an arrow key on a row, or from its menu, which a
// phone has too. It is theirs alone, one for each project. A row Pi Roam draws can be dragged into a chat already, as the browser's own
// drag of its link: dropped among its own rows that same drag moves it, anywhere else it stays what it was.
import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type Command, useAction, useKeyMatch, useMessages } from "@earendil-works/pi-roam/v1/web";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { type DragEvent, type KeyboardEvent, startTransition, useMemo, useOptimistic, useRef, useState } from "react";
import { useKnown } from "./known.ts";
import { messages } from "./messages.ts";
import { shellPlugin } from "./plugin.ts";
import { AppsOrder } from "./preferences.ts";
import type { ThingRow } from "./projects.ts";

/** Each listens on a row that has the focus, as Pi Roam's "Open row menu" does: nowhere else does it mean anything. */
export const MoveUp: Command = {
	id: shellPlugin.id("move-row-up"),
	title: messages.message("moveRowUp"),
	keys: ["alt+up"],
};
export const MoveDown: Command = {
	id: shellPlugin.id("move-row-down"),
	title: messages.message("moveRowDown"),
	keys: ["alt+down"],
};

/** `rows` as `kept` has them. One it doesn't know comes last, the newest at the end: ids grow with time. */
function ordered(rows: readonly ThingRow[], kept: readonly ThingId[]): readonly ThingRow[] {
	if (kept.length === 0) return rows;
	const place = ({ thing }: ThingRow) => (kept.includes(thing) ? kept.indexOf(thing) : kept.length);
	return rows.toSorted((a, b) => place(a) - place(b) || (a.thing < b.thing ? -1 : 1));
}

/** This person's orders of all projects, and what shows new ones until they are saved. */
export type AppsOrders = {
	readonly all: Record<string, ThingId[]>;
	readonly show: (all: Record<string, ThingId[]>) => void;
};

/**
 * For the whole sidebar at once: they are saved as one, so a move in one project has to know one in another that is still
 * under way. `undefined` until they are known.
 */
export function useAppsOrders(): AppsOrders | undefined {
	const [all, show] = useOptimistic(useKnown(AppsOrder));
	return useMemo(() => all && { all, show }, [all, show]);
}

/** Where a dragged row would go: before that one, or `null`, after the last. */
type Before = ThingId | null;

/** The rows of `project` in this person's order, and what moves them. */
export function useAppsOrder(project: WorkspaceId, { all, show }: AppsOrders, byName: readonly ThingRow[]) {
	const { t } = useMessages(messages);
	const [, set] = usePreference(AppsOrder);
	const { overlap, error } = useAction();
	const kept = all[project] ?? NONE;
	const [said, say] = useState("");
	const rows = ordered(byName, kept);
	const ids = rows.map(({ thing }) => thing);

	const move = (thing: ThingId, before: Before) => {
		const others = ids.filter((each) => each !== thing);
		// Also those that aren't here now, so that one that comes back stands where it did.
		const next = [...kept, ...ids.filter((each) => !kept.includes(each))].filter((each) => each !== thing);
		const last = others.at(-1);
		next.splice(before !== null ? next.indexOf(before) : last ? next.indexOf(last) + 1 : 0, 0, thing);
		const orders = { ...all, [project]: next };
		const at = (before === null ? others.length : others.indexOf(before)) + 1;
		const name = rows.find((row) => row.thing === thing)?.name ?? "";
		return new Promise<void>((done) => {
			startTransition(async () => {
				show(orders);
				const saved = await overlap((ctx) => set(orders, ctx));
				if (saved.kind === "done") say(t("movedTo", name, at, ids.length));
				done();
			});
		});
	};
	/** Moves it one place; nothing where it is the first or the last already. */
	const step = (thing: ThingId, by: -1 | 1) => {
		const at = ids.indexOf(thing);
		if (at + by < 0 || at + by >= ids.length) return undefined;
		return () => move(thing, (by === -1 ? ids[at - 1] : ids[at + 2]) ?? null);
	};
	return { rows, step, error, said, ...useDrag(ids, move), onKeyDown: useKeys(step) };
}
const NONE: readonly ThingId[] = [];

/** The thing whose row's link an event is on. */
const thingAt = (target: EventTarget) =>
	(target instanceof Element ? target.closest<HTMLElement>("[data-coding-thing]") : null)?.dataset.codingThing as
		| ThingId
		| undefined;

function useKeys(step: (thing: ThingId, by: -1 | 1) => (() => Promise<void>) | undefined) {
	const isUp = useKeyMatch(MoveUp);
	const isDown = useKeyMatch(MoveDown);
	return (event: KeyboardEvent) => {
		const by = isUp(event.nativeEvent) ? -1 : isDown(event.nativeEvent) ? 1 : undefined;
		const thing = thingAt(event.target);
		if (by === undefined || thing === undefined) return;
		event.preventDefault();
		const link = event.target as Element;
		// React gives a row it moved its focus back, but leaves the scrolling where it was.
		void step(thing, by)?.().then(() => link.scrollIntoView({ block: "nearest" }));
	};
}

/** Takes the drags that began on a row of `ids`, and no others: neither a file nor another project's row. */
function useDrag(ids: readonly ThingId[], move: (thing: ThingId, before: Before) => Promise<void>) {
	const dragged = useRef<ThingId>(undefined);
	/** Where it would go now, while it is over the rows. */
	const [to, setTo] = useState<{ readonly thing: ThingId; readonly before: Before }>();
	const end = () => {
		dragged.current = undefined;
		setTo(undefined);
	};
	/** None where it would stay in its place. */
	const placeAt = (event: DragEvent, thing: ThingId): Before | undefined => {
		const index = [...event.currentTarget.children].findIndex((row) => {
			const { top, height } = row.getBoundingClientRect();
			return event.clientY < top + height / 2;
		});
		const at = ids.indexOf(thing);
		const to = index === -1 ? ids.length : index;
		return to === at || to === at + 1 ? undefined : (ids[to] ?? null);
	};
	return {
		to,
		drag: {
			onDragStart: (event: DragEvent) => {
				dragged.current = thingAt(event.target);
				// Pi Roam lets it be copied alone, into a chat; here it moves.
				if (dragged.current !== undefined) event.dataTransfer.effectAllowed = "copyMove";
			},
			onDragOver: (event: DragEvent) => {
				const thing = dragged.current;
				if (thing === undefined || !ids.includes(thing)) return;
				event.preventDefault();
				event.dataTransfer.dropEffect = "move";
				const before = placeAt(event, thing);
				setTo((now) =>
					before === undefined
						? undefined
						: now?.before === before && now.thing === thing
							? now
							: { thing, before },
				);
			},
			onDragLeave: (event: DragEvent) => {
				if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setTo(undefined);
			},
			onDrop: (event: DragEvent) => {
				const thing = dragged.current;
				if (thing === undefined || !ids.includes(thing)) return;
				event.preventDefault();
				const before = placeAt(event, thing);
				end();
				if (before !== undefined) void move(thing, before);
			},
			onDragEnd: end,
		},
	};
}
