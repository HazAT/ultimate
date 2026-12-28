// Which step of a running command runs now. Where bash said so (`../shared/command-trace.ts`), that one; else where its
// words alone say so: `sleep`s take what they name, an `echo` no time, and once those are over the last step is the one
// left. Anything else could take any time, and after it nobody knows.
import type { Trace } from "../shared/command-trace.ts";
import type { CommandStep, ReadCommand } from "../shared/command-words.ts";

export type Now = {
	/** The step, counted as the card lists them: the leading `cd` and `export` first. */
	readonly step: number;
	/** In ms, until it is over at the latest; none where nothing bounds it. */
	readonly left?: number;
	/** In ms, how long it has run, where bash said when it began. */
	readonly since?: number;
};

/** Words that take no time and never fail, so the next step surely follows at once; not with a command inside. */
const INSTANT = /^(?:echo|printf|:|true|pwd|date)(?:\s|$)/;
const INSIDE = /`|[$<>]\(/;

/** Such a step, or a `cat` that writes what follows it into a file. */
const instant = ({ text, programs, heredocs }: CommandStep) =>
	!INSIDE.test(text) && (INSTANT.test(text) || (/^cat\s/.test(text) && programs.length === 1 && heredocs.length > 0));
const DURATION = /^(\d*\.?\d+)([smhd]?)$/;
const UNIT = { "": 1, s: 1, m: 60, h: 3600, d: 86_400 } as const;

/** `sleep`'s seconds, as GNU sleep adds them up: `sleep 1m 30s`. */
function sleepOf(text: string): number | undefined {
	const [name, ...words] = text.trim().split(/\s+/);
	if (name !== "sleep" || words.length === 0) return undefined;
	let total = 0;
	for (const word of words) {
		const seconds = secondsOf(word);
		if (seconds === undefined) return undefined;
		total += seconds;
	}
	return total;
}

/** The seconds of `timeout`'s duration, before the program it runs. */
function timeoutOf(text: string): number | undefined {
	const words = text.trim().split(/\s+/);
	if (words[0] !== "timeout") return undefined;
	let at = 1;
	while (words[at]?.startsWith("-")) at += ["-k", "-s", "--kill-after", "--signal"].includes(words[at]!) ? 2 : 1;
	return words[at + 1] === undefined ? undefined : secondsOf(words[at]!);
}

function secondsOf(word: string): number | undefined {
	const found = DURATION.exec(word);
	return found === null ? undefined : Number(found[1]) * UNIT[found[2] as keyof typeof UNIT];
}

/** The step that runs `elapsed` ms after the command began; none where its words can't tell. */
export function nowIn({ lead, steps, whole }: ReadCommand, elapsed: number): Now | undefined {
	if (!whole) return undefined;
	let start = 0;
	for (const [index, step] of steps.entries()) {
		// `a || b` runs b only if a failed.
		if (index > 0 && step.operator === "||") return undefined;
		const at = lead.length + index;
		const sleep = sleepOf(step.text);
		const last = index === steps.length - 1;
		if (sleep !== undefined) {
			const end = start + sleep * 1000;
			if (elapsed < end) return { step: at, left: end - elapsed };
			start = end;
		} else if (last) {
			const limit = timeoutOf(step.text);
			const left = limit === undefined ? undefined : start + limit * 1000 - elapsed;
			return left === undefined || left < 0 ? { step: at } : { step: at, left };
		} else if (!instant(step)) return undefined;
	}
	return undefined;
}

/** How long its `sleep` or `timeout` lets `step` run from its start, in ms; none where nothing bounds it. */
function boundOf(step: CommandStep): number | undefined {
	const seconds = sleepOf(step.text) ?? timeoutOf(step.text);
	return seconds === undefined ? undefined : seconds * 1000;
}

/** The step bash said runs `elapsed` ms after the command began; none once its trap went. */
export function nowTraced(
	{ lead, steps }: ReadCommand,
	{ steps: began, gone }: Trace,
	elapsed: number,
): Now | undefined {
	const step = began.length - 1;
	const at = began[step];
	const running = [...lead, ...steps][step];
	if (gone || at === undefined || at === null || running === undefined) return undefined;
	const since = Math.max(0, elapsed - at);
	const bound = boundOf(running);
	return bound === undefined || bound < since ? { step, since } : { step, since, left: bound - since };
}

/** How long each step took, in ms, where bash said when it began and the next one did; `ended` is when the command was over. */
export function tookOf({ steps: began, gone }: Trace, ended: number | undefined): (number | undefined)[] {
	return began.map((at, index) => {
		if (at === null) return undefined;
		const next = began.slice(index + 1).find((later) => later !== null);
		const end = next ?? (gone ? undefined : ended);
		return end === undefined || end === null ? undefined : end - at;
	});
}
