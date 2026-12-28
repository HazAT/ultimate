// When a command began, and after how many seconds the tool ends it: what `ultimate.crew` gives a `bash` call as its
// details while it runs, for its card to count with, and where it can tell, which of its steps began when. Pi Roam's
// page knows none of it.
import type { Trace } from "./command-trace.ts";

export type CommandClock = {
	/** When the tool began to run it, the server's time in ms. */
	readonly startedAt: number;
	/** Seconds after which the tool ends it: the call's `timeout`, else the limit of all commands. */
	readonly timeout: number;
	/** Its steps, as bash told them: only on the machine the Pi runs on. */
	readonly trace?: Trace;
	/** When it was over, in ms after `startedAt`: set once it is, where it has a `trace`. */
	readonly endedAt?: number;
};

/** The clock in a call's details; none where they hold another tool's or nothing. Stored data: read, never trusted. */
export function clockOf(details: unknown): CommandClock | undefined {
	if (typeof details !== "object" || details === null) return undefined;
	const { startedAt, timeout, trace, endedAt } = details as Record<string, unknown>;
	if (typeof startedAt !== "number" || typeof timeout !== "number") return undefined;
	const steps = traceIn(trace);
	return {
		startedAt,
		timeout,
		...(steps === undefined ? {} : { trace: steps }),
		...(typeof endedAt === "number" ? { endedAt } : {}),
	};
}

function traceIn(trace: unknown): Trace | undefined {
	if (typeof trace !== "object" || trace === null) return undefined;
	const { steps, gone } = trace as Record<string, unknown>;
	if (!Array.isArray(steps) || !steps.every((at) => at === null || typeof at === "number")) return undefined;
	return { steps, ...(gone === true ? { gone } : {}) };
}
