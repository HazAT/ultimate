/// <reference lib="esnext.temporal" />
// When an automation fires. Pure: the time is always an argument.
import { EpochMs, epochOf, int, lit, obj, SessionId, type Static, str, union } from "@earendil-works/pi-roam/v1";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const UNITS = { s: SECOND, m: MINUTE, h: 60 * MINUTE, d: 24 * 60 * MINUTE } as const;

/** The shortest interval: every fire is a run of a model. */
const SHORTEST = MINUTE;

const Once = obj({ kind: lit("once"), at: EpochMs });
const Every = obj({ kind: lit("every"), ms: int({ min: SHORTEST, max: 366 * UNITS.d }) });
/** Minute, hour, day of month, month, weekday, on the clock of `timeZone`. */
const Cron = obj({ kind: lit("cron"), line: str({ min: 1, max: 200 }), timeZone: str({ min: 1, max: 100 }) });
/** The next final answer of `session`, once. */
const Answer = obj({ kind: lit("answer"), session: SessionId });
/** Whenever the context of the session it sends to gets as full as `above` percent; again only after it was `REARM` points lower. */
const Fill = obj({ kind: lit("context"), above: int({ min: 1, max: 95 }) });

/** As version 1 of the table stored it: never to be changed. */
export const ScheduleV1 = union([Once, Every, Cron, Answer]);
export const Schedule = union([Once, Every, Cron, Answer, Fill]);
export type Schedule = Static<typeof Schedule>;

/** How many points a context has to fall below its line before the line counts again. */
export const REARM = 10;

/** What is wrong with a schedule, in words for whoever wrote it. */
export class ScheduleError extends Error {}

/** `text` ("30s", "2m", "1h", "1d") in milliseconds. */
export function durationOf(text: string): number {
	const [, count, unit] = /^(\d+(?:\.\d+)?)\s*([smhd])$/.exec(text.trim()) ?? [];
	if (count === undefined) throw new ScheduleError(`"${text}" is no duration: use 30s, 2m, 1h or 1d`);
	return Math.round(Number(count) * UNITS[unit as keyof typeof UNITS]);
}

/** The instant `text` names: with an offset as it stands, without one on the clock of `timeZone`. */
export function instantOf(text: string, timeZone: string): EpochMs {
	try {
		return epochOf(Temporal.Instant.from(text).epochMilliseconds);
	} catch {
		try {
			return epochOf(Temporal.PlainDateTime.from(text).toZonedDateTime(timeZone).epochMilliseconds);
		} catch {
			throw new ScheduleError(`"${text}" in ${timeZone} is no time: use 2026-12-01T09:00 or 2026-12-01T09:00:00Z`);
		}
	}
}

type CronLine = {
	readonly minutes: readonly number[];
	readonly hours: readonly number[];
	readonly onDay: (date: Temporal.PlainDate) => boolean;
};

const FIELDS = [
	["minute", 0, 59],
	["hour", 0, 23],
	["day of month", 1, 31],
	["month", 1, 12],
	["weekday", 0, 7],
] as const;

/** One field: numbers, lists, ranges and steps. */
function valuesOf(text: string, [name, min, max]: (typeof FIELDS)[number]): number[] {
	const values = new Set<number>();
	for (const item of text.split(",")) {
		const match = /^(?:\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(item);
		const step = Number(match?.[3] ?? 1);
		const first = Number(match?.[1] ?? min);
		// `5/10` starts at 5 and goes on to the end, as `*` does.
		const last = Number(match?.[2] ?? (match?.[1] === undefined || match[3] !== undefined ? max : first));
		if (match === null || step < 1 || first < min || last > max || first > last)
			throw new ScheduleError(`"${text}" is no ${name} of a cron line (${min} to ${max}; lists, ranges, steps)`);
		for (let value = first; value <= last; value += step) values.add(value);
	}
	return [...values].sort((a, b) => a - b);
}

function cronOf(line: string): CronLine {
	const texts = line.trim().split(/\s+/);
	if (texts.length !== FIELDS.length)
		throw new ScheduleError(`"${line}" is no cron line: minute, hour, day of month, month, weekday`);
	const [minutes, hours, days, months, weekdays] = FIELDS.map((field, i) => valuesOf(texts[i]!, field));
	const free = (text: string) => text.startsWith("*");
	// Cron's own rule: with both a day of month and a weekday given, either one is enough.
	const both = !free(texts[2]!) && !free(texts[4]!);
	return {
		minutes: minutes!,
		hours: hours!,
		onDay: ({ day, month, dayOfWeek }) => {
			if (!months!.includes(month)) return false;
			const inMonth = days!.includes(day);
			const inWeek = weekdays!.includes(dayOfWeek) || (dayOfWeek === 7 && weekdays!.includes(0));
			return both ? inMonth || inWeek : inMonth && inWeek;
		},
	};
}

/**
 * A line that says no more than times on days, as those: `hours` and `minute` of each day, or of the `days` of the week
 * (0 is Sunday). `undefined`: any other line, which only cron says well.
 */
export function daysOf(line: string): { hours: number[]; minute: number; days: number[] | undefined } | undefined {
	const [minutes = "", hours = "", day, month, weekday = ""] = line.trim().split(/\s+/);
	if (!/^\d+$/.test(minutes) || !/^\d+(,\d+){0,3}$/.test(hours) || day !== "*" || month !== "*") return undefined;
	const days = weekday === "*" ? undefined : [...new Set(valuesOf(weekday, FIELDS[4]).map((each) => each % 7))].sort();
	return { hours: valuesOf(hours, FIELDS[1]), minute: Number(minutes), days };
}

/** Long enough to meet a 29 February on any side of a century. */
const DAYS_AHEAD = 9 * 366;

/**
 * The first fire of `line` after `after`. When the clocks go forward, a time that is skipped fires as much later (2:30
 * at 3:30). When they go back, a time that comes twice fires the first time; a line for every hour fires in both.
 */
function cronAfter(line: string, timeZone: string, after: number): EpochMs {
	const { minutes, hours, onDay } = cronOf(line);
	let date: Temporal.PlainDate;
	try {
		date = Temporal.Instant.fromEpochMilliseconds(after).toZonedDateTimeISO(timeZone).toPlainDate();
	} catch {
		throw new ScheduleError(`"${timeZone}" is no time zone: use a name such as Europe/Vienna`);
	}
	const everyHour = hours.length === 24;
	for (let ahead = 0; ahead < DAYS_AHEAD; ahead++, date = date.add({ days: 1 })) {
		if (!onDay(date)) continue;
		// The day's earliest, not the first: a skipped 2:15 comes after 2:30, and a repeated hour may overlap the next.
		let next = Number.POSITIVE_INFINITY;
		for (const hour of hours)
			for (const minute of minutes) {
				const wall = date.toPlainDateTime({ hour, minute });
				const at = wall.toZonedDateTime(timeZone);
				const again = everyHour && at.toPlainDateTime().equals(wall);
				const times = again ? [at, wall.toZonedDateTime(timeZone, { disambiguation: "later" })] : [at];
				for (const { epochMilliseconds } of times)
					if (epochMilliseconds > after) next = Math.min(next, epochMilliseconds);
			}
		if (next !== Number.POSITIVE_INFINITY) return epochOf(next);
	}
	throw new ScheduleError(`"${line}" never comes`);
}

/**
 * When `schedule` fires next after `now`, `null` when no clock says it. An interval counts on from `due`, its last
 * planned fire, so it doesn't drift and skips what was missed.
 */
export function nextOf(schedule: Schedule, now: number, due = now): EpochMs | null {
	switch (schedule.kind) {
		case "once":
			return schedule.at;
		case "every":
			return epochOf(due + (Math.floor(Math.max(0, now - due) / schedule.ms) + 1) * schedule.ms);
		case "cron":
			return cronAfter(schedule.line, schedule.timeZone, now);
		case "answer":
		case "context":
			return null;
	}
}

/** An interval as its largest whole unit: "2 hours". */
export function intervalOf(ms: number): {
	readonly count: number;
	readonly unit: "day" | "hour" | "minute" | "second";
} {
	if (ms % UNITS.d === 0) return { count: ms / UNITS.d, unit: "day" };
	if (ms % UNITS.h === 0) return { count: ms / UNITS.h, unit: "hour" };
	if (ms % UNITS.m === 0) return { count: ms / UNITS.m, unit: "minute" };
	return { count: Math.round(ms / SECOND), unit: "second" };
}

/** `schedule` in words for agents (English: prompts are never translated). */
export function wordsOf(schedule: Schedule): string {
	switch (schedule.kind) {
		case "once":
			return `once at ${new Date(schedule.at).toISOString()}`;
		case "every": {
			const { count, unit } = intervalOf(schedule.ms);
			return count === 1 ? `every ${unit}` : `every ${count} ${unit}s`;
		}
		case "cron":
			return `cron ${schedule.line} ${schedule.timeZone}`;
		case "answer":
			return `once session ${schedule.session} answers`;
		case "context":
			return `when its session's context passes ${schedule.above}%`;
	}
}
