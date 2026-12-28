// When a command began, and after how many seconds the tool ends it: what `ultimate.crew` gives a `bash` call as its
// details while it runs, for its card to count with. Pi Roam's page knows neither.

export type CommandClock = {
	/** When the tool began to run it, the server's time in ms. */
	readonly startedAt: number;
	/** Seconds after which the tool ends it: the call's `timeout`, else the limit of all commands. */
	readonly timeout: number;
};

/** The clock in a call's details; none where they hold another tool's or nothing. Stored data: read, never trusted. */
export function clockOf(details: unknown): CommandClock | undefined {
	if (typeof details !== "object" || details === null) return undefined;
	const { startedAt, timeout } = details as Record<string, unknown>;
	return typeof startedAt === "number" && typeof timeout === "number" ? { startedAt, timeout } : undefined;
}
