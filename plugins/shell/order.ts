// Who stands where in the tree, without page code: whoever needs somebody first, which helpers show, and when they fold.
import type { SubagentRow } from "@earendil-works/pi-roam/v1/sessions";
import type { State } from "./states.ts";

const RANK: Partial<Record<State, number>> = {
	waits: 0,
	stuck: 1,
	starting: 2,
	working: 2,
	testing: 2,
	submitted: 4,
	waiting: 4,
	landing: 4,
};

/** Whoever needs this person, then who is stuck, then who works or tests, then who rests or waits for somebody else, then what the lander has. Equals keep their order. */
export function byNeed<T extends { readonly state: State }>(items: readonly T[]): T[] {
	const rank = ({ state }: T) => RANK[state] ?? 3;
	return items.toSorted((a, b) => rank(a) - rank(b));
}

const HOUR = 60 * 60_000;
/** After how many minutes without anything new a helper at work is called quiet. */
export const QUIET = 4;

type Doing = "starting" | "working" | "failed" | "done";

export function doingOf({ run, lastActivityAt }: SubagentRow): Doing {
	if (run.kind === "busy") return "working";
	if (run.kind === "failed") return "failed";
	// Idle before its worker first reported it.
	return run.kind === "idle" && lastActivityAt === 0 ? "starting" : "done";
}

/**
 * The helpers to show of `rows`, a session's subagents newest first: those that failed, then those at work, the oldest
 * first. A failure is its starter's to handle, who was told: it goes once the starter `handedOver` its own work, and after an hour.
 */
export function helpersOf(rows: readonly SubagentRow[], handedOver: boolean, now: number): SubagentRow[] {
	const oldest = rows.toReversed();
	const failed = oldest.filter((row) => doingOf(row) === "failed" && !handedOver && now - row.lastActivityAt < HOUR);
	return [...failed, ...oldest.filter((row) => ["working", "starting"].includes(doingOf(row)))];
}

/** The most rows of helpers in one project; about what a laptop's sidebar holds beside five coordinators. */
const MOST = 15;

/** Whose helpers are one line, given how many each has: everybody's past `each`, then the largest crowds past `MOST`. */
export function foldedOf<K>(counts: ReadonlyMap<K, number>, each: number): Set<K> {
	const folded = new Set([...counts].flatMap(([key, count]) => (count > each ? [key] : [])));
	const open = [...counts].filter(([key, count]) => !folded.has(key) && count > 1).sort(([, a], [, b]) => a - b);
	let rows = [...counts].reduce((sum, [key, count]) => (folded.has(key) ? sum : sum + count), 0);
	while (rows > MOST) {
		const last = open.pop();
		if (last === undefined) break;
		folded.add(last[0]);
		rows -= last[1];
	}
	return folded;
}
