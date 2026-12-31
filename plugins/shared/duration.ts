/** How long something took: "840ms", "4.7s", "1m 33s", "2h 5m". */
export function duration(ms: number, locale?: string): string {
	if (ms < 1000) return `${Math.max(0, Math.floor(ms))}ms`;
	if (ms < 10_000) return `${decimal(Math.floor(ms / 100) / 10, locale)}s`;
	const seconds = Math.floor(ms / 1000);
	const at = UNITS.findIndex(([size]) => seconds >= size);
	const [size, unit] = UNITS[at]!;
	const next = UNITS[at + 1];
	const minor = next === undefined ? 0 : Math.floor((seconds % size) / next[0]);
	return `${Math.floor(seconds / size)}${unit}${next === undefined || minor === 0 ? "" : ` ${minor}${next[1]}`}`;
}

const decimal = (value: number, locale?: string) =>
	value.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });

const UNITS = [
	[86_400, "d"],
	[3600, "h"],
	[60, "m"],
	[1, "s"],
] as const;

/** "14:05" today, else "Dec 25, 14:05", in `locale`. */
export function clock(at: number, locale: string | undefined): string {
	const today = new Date(at).toDateString() === new Date().toDateString();
	return new Date(at).toLocaleString(locale, {
		hour: "2-digit",
		minute: "2-digit",
		hourCycle: "h23",
		...(today ? {} : { day: "numeric", month: "short" }),
	});
}
