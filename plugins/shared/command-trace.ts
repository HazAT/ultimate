// Which step of a command runs, as bash itself says: a DEBUG trap set in front of the command writes the time, the line
// and the words of each simple command it runs to a file, which `ultimate.crew` reads while it runs and matches to the
// steps its card lists. The trap leaves what the command sees as it was: `$?`, `$_`, `PIPESTATUS`, `set -e`, `set -x`'s
// lines, its output. It goes after `TRACED` commands, as each costs a little; a command that sets its own takes its place.
// Only a command of several steps gets it: one step has nothing to mark, and a command bash can't read would show the
// trap in its error.
import type { ReadCommand } from "./command-words.ts";

/** How many commands the trap writes down before it goes. */
const TRACED = 300;

/** What the trap writes once it went: from then on nobody knows which step runs. */
const GONE = "-";

/** A command that sets a DEBUG trap of its own, or takes ours away. */
const TRAPS = /^trap\b.*\bDEBUG\b/;

/** Whether `read` has steps to mark. */
export const traceable = (read: ReadCommand) => read.whole && read.lead.length + read.steps.length > 1;

/** Bash's own words between single quotes. */
const quoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

/**
 * `command` with the trap in front, on its first line, so that `$LINENO` and the lines of its errors stay as they were.
 * Only a bash that has `$EPOCHREALTIME` (5.0 on) sets it; any other shell runs the command as it is.
 */
export function traced(command: string, file: string): string {
	// `$_` is the last word of the command before: kept from before the trap, and given back after each of its runs.
	const trap = [
		"{ ((__ultimate_n)) && __ultimate_=$_;",
		`if ((++__ultimate_n > ${TRACED})); then trap - DEBUG; printf "%s\\0" ${GONE} >>"$__ultimate_file" || :;`,
		`else printf "%s %s %s\\0" "$EPOCHREALTIME" "$((LINENO - __ultimate_line))" "$BASH_COMMAND" >>"$__ultimate_file" || :; fi;`,
		// Its own lines go nowhere: neither `set -x`'s nor a write that failed.
		': "$__ultimate_"; } 2>/dev/null',
	].join(" ");
	return [
		"__ultimate_=$_;",
		// biome-ignore lint/suspicious/noTemplateCurlyInString: bash's words, not JavaScript's.
		'if [ -n "${EPOCHREALTIME-}" ]; then',
		`__ultimate_n=0 __ultimate_line=$((LINENO - 1)) __ultimate_file=${quoted(file)};`,
		`trap ${quoted(trap)} DEBUG; else : "$__ultimate_"; fi; ${command}`,
	].join(" ");
}

/** Where the steps of a command began, in ms after `startedAt`; `null` for one it went past without running. */
export type Trace = {
	readonly steps: (number | null)[];
	/** Whether the trap went: then the step that ran last may be over. */
	readonly gone?: true;
};

type Seen = { readonly at: number; readonly line: number; readonly words: string };

/** The trap's records, as it wrote them so far; a record cut off at its end waits for the next read. */
function records(written: string, startedAt: number): { list: Seen[]; gone: boolean } {
	const list: Seen[] = [];
	const parts = written.split("\0");
	for (const part of parts.slice(0, -1)) {
		if (part === GONE) return { list, gone: true };
		const [time = "", line = "", ...words] = part.split(" ");
		// `$EPOCHREALTIME` takes the locale's decimal sign.
		const at = Number(time.replace(",", ".")) * 1000 - startedAt;
		if (Number.isFinite(at))
			list.push({ at: Math.max(0, Math.round(at)), line: Number(line), words: words.join(" ") });
	}
	return { list, gone: false };
}

/**
 * The steps `written`'s records ran, as `readCommand` lists them (the leading `cd` and `export` first). A record goes to a
 * step on its line: the one that runs while it says those words (a loop), else the next with exactly its words, else
 * the next that has them, else the next on that line. After a loop or an `if` on one line that is a guess.
 */
export function traceOf(read: ReadCommand, written: string, startedAt: number): Trace | undefined {
	const all = [...read.lead, ...read.steps];
	const { list, gone: over } = records(written, startedAt);
	let gone = over;
	const steps: (number | null)[] = [];
	let now = -1;
	for (const { at, line, words } of list) {
		const said = words.split("\n")[0]!.trim();
		// Its own trap writes nothing to us: from here on nobody knows.
		if (TRAPS.test(said)) {
			gone = true;
			break;
		}
		const on = all
			.map((step, index) => ({ index, text: step.text.trim() }))
			.filter(({ index }) => index >= now && all[index]!.lines[0] <= line && line <= all[index]!.lines[1]);
		const later = on.filter(({ index }) => index > now);
		const running = on.find(({ index }) => index === now);
		const step = running?.text.includes(said)
			? now
			: (
					later.find(({ text }) => text === said) ??
					later.find(({ text }) => text.includes(said)) ??
					running ??
					later[0]
				)?.index;
		if (step === undefined || step === now) continue;
		while (steps.length < step) steps.push(null);
		steps.push(at);
		now = step;
	}
	if (steps.length === 0 && !gone) return undefined;
	return { steps, ...(gone ? { gone: true as const } : {}) };
}
