// Whether a limit lasts until it starts over, at the pace of its window so far: the share used against the share of the
// window gone when it was read. From the figures the bar already has; nothing is asked for it.
import type { Limit } from "./contract.ts";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
/** Before this share of its window has gone, the pace says too little. */
const EARLY = 0.05;

/** `lasts`, or when it runs out at this pace; `undefined`: too little to tell. */
export type Pace = "lasts" | number | undefined;

/** `limit`, as read at `at`, seen at `now`. Only for a limit that is neither reached nor started over. */
export function paceOf({ name, used, resetsAt }: Limit, at: number, now: number): Pace {
	const length = lengthOf(name.split(":")[0] ?? "", resetsAt);
	if (length === undefined || resetsAt <= at) return undefined;
	const gone = at - (resetsAt - length);
	if (gone < EARLY * length) return undefined;
	if (used <= 0) return "lasts";
	const end = at + ((1 - used) / used) * gone;
	if (end >= resetsAt) return "lasts";
	// It would be gone already: what was used since isn't known.
	return end > now ? end : undefined;
}

/** How long the window named `name` is (`sources.ts` names them by their length); `undefined`: unknown. */
function lengthOf(name: string, resetsAt: number): number | undefined {
	if (name === "five_hour") return 5 * HOUR;
	if (name.startsWith("seven_day")) return 7 * DAY;
	if (name === "month") return resetsAt - monthBefore(resetsAt);
	const [, count, unit] = /^(\d+)_(hours|days)$/.exec(name) ?? [];
	return count === undefined ? undefined : Number(count) * (unit === "days" ? DAY : HOUR);
}

/** The same day and time a month before `at`, or the month's last day. */
function monthBefore(at: number): number {
	const date = new Date(at);
	const day = date.getUTCDate();
	date.setUTCDate(1);
	date.setUTCMonth(date.getUTCMonth() - 1);
	const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
	date.setUTCDate(Math.min(day, last));
	return date.getTime();
}
