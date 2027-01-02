// The rules of the harness this plugin holds agents to (`../shared/rule.ts`).
import {
	type AndOr,
	type ArithmeticExpression,
	type ArithmeticFor,
	type CompoundList,
	type PipelineNode,
	parse,
	type Statement,
	type Word,
} from "unbash";
import type { AnyRule, ToolRule } from "../shared/rule.ts";

/** Sleeping this long, in seconds, holds a run that something else could wake. */
const LONG = 30;
/** What waits instead, and wakes the agent when it ends: our own `test`, as a coordinator calls it and as scripts do. */
const DIRECT_TEST = "crew_test";
const TEST = "ultimate__crew__tools__test";
/** What wakes a session at a time, instead of a `test` that only waits. */
const SCHEDULE = "ultimate__automations__schedule__create";
/** What wakes a branch once another one landed. */
const WAIT = "ultimate__branches__repository__wait";
/** How to wait for a time or a branch without a run that only waits. */
const WAKE = `To be woken at a time, end your turn after \`${SCHEDULE}({ name: "Look again", text: "<what to do then>", in: "12m" })\` (in code mode \`tools.${SCHEDULE}\`; \`in\` takes 30s, 2m, 1h, 1d): it sends \`text\` to this session then. To go on once another branch has landed, call \`${WAIT}({ for })\` instead.`;

export const RULES: readonly AnyRule[] = [
	{
		name: "no-sleep",
		tool: "bash",
		replaces: ["Never wait, poll or sleep in a run", "Never wait or poll for it."],
		check: async ({ arguments: { command } }, api, context) => {
			if (typeof command !== "string") return undefined;
			const seconds = sleeps(command);
			if (seconds < LONG) return undefined;
			// An agent with neither has nothing better to do than wait: a helper, a session outside Ultimate.
			const { tools, callable } = await api.agent(context);
			if (![...tools, ...callable].some(({ name }) => name === DIRECT_TEST || name === TEST || name === SCHEDULE))
				return undefined;
			return seconds === Number.POSITIVE_INFINITY
				? "a loop that sleeps until something happens"
				: `sleeps ${seconds} s`;
		},
		act: {
			refuse: `This command sleeps 30 s or more in the foreground, which holds your run while nothing can wake you. Where work follows the wait, start it as a command with \`${DIRECT_TEST}({ command })\` (where it is no tool of yours, in code mode \`tools.${TEST}\`) and end your turn: its end wakes you. Where you have neither, a wait for something to happen is an automation whose \`script\` looks at an interval and wakes you when it did (\`${SCHEDULE}\` with \`every\` and \`news: "agent"\`), and a long command a helper's. Where the project has a command that returns once what you wait for is ready (as \`scripts/lab wait\` in Ultimate's own repository, for its lab), run that instead. Where nothing follows: ${WAKE} If you really need to sleep here, make the same call again and it runs.`,
		},
	},
	{
		name: "no-idle-test",
		tool: [DIRECT_TEST, TEST],
		replaces: [],
		check: async ({ arguments: { command } }, api, context) => {
			if (typeof command !== "string" || !idles(command)) return undefined;
			// An agent that can't make an automation has no better way to wait.
			const { tools, callable } = await api.agent(context);
			if (![...tools, ...callable].some(({ name }) => name === SCHEDULE)) return undefined;
			return "a test that only waits";
		},
		act: {
			refuse: `This command does nothing but wait: it would show as a test running while none does. ${WAKE} If the wait really belongs in a test, make the same call again and it runs.`,
		},
	} satisfies ToolRule,
];

/** Programs that do no work of their own beside waiting: they say something. */
const IDLE = new Set(["echo", "printf", "true", "false", ":", "date"]);

/** A command substitution, which runs a command of its own: `$(…)`, backticks, `<(…)`; not `$((…))`. */
const SUBSTITUTION = /\$\((?!\()|`|<\(/;

/** What a piece of a command does, from least to most: prints at most, waits, works. */
const NOTHING = 0;
const WAITS = 1;
const WORKS = 2;
type Does = typeof NOTHING | typeof WAITS | typeof WORKS;
const most = (each: readonly Does[]): Does => Math.max(NOTHING, ...each) as Does;

/**
 * Whether `command` only waits: each program it runs sleeps, reads, waits or prints (`sleep 720; echo waited`, a loop of
 * sleeps and echoes, `timeout 60 true`), and one of them waits. A condition (`[ -f x ]`, `pgrep`, `curl`), a command
 * substitution, a redirection or any other program is work. A command that can't be read: no.
 */
function idles(command: string): boolean {
	return script(command) === WAITS;
}

function script(command: string): Does {
	try {
		const read = parse(command);
		return read.errors?.length ? WORKS : statements(read.commands);
	} catch {
		// What can't be read may do anything: it is let through, and bash says what is wrong with it.
		return WORKS;
	}
}

const statements = (list: readonly Statement[]): Does => most(list.map(({ command }) => does(command)));

function does(n: PipelineNode | AndOr): Does {
	switch (n.type) {
		case "Command":
			// A variable set before it is no work, unless a command substitution makes it.
			if (n.redirects.length > 0 || n.prefix.some((each) => "text" in each && SUBSTITUTION.test(each.text)))
				return WORKS;
			return n.name === undefined
				? NOTHING
				: program([n.name.value, ...n.args.map((arg) => (arg.type === "Word" ? arg.value : arg.text))]);
		case "AndOr":
		case "Pipeline":
			return most(n.commands.map(does));
		case "Negation":
		case "Time":
			return n.command === undefined ? NOTHING : does(n.command);
		case "Subshell":
		case "BraceGroup":
		case "For":
		case "Select":
		case "ArithmeticFor":
			return statements(n.body.commands);
		case "While":
			return most([statements(n.clause.commands), statements(n.body.commands)]);
		case "If":
			return most([
				statements(n.clause.commands),
				statements(n.then.commands),
				n.else === undefined ? NOTHING : n.else.type === "If" ? does(n.else) : statements(n.else.commands),
			]);
		case "ArithmeticCommand":
			return NOTHING;
		default:
			// A condition (`[[ ]]`), a function, a coprocess, a redirection around a block, a `case`: work.
			return WORKS;
	}
}

/** What program `words` does, through `timeout`, `nohup`, `env` and `bash -c`. */
function program([name, ...args]: readonly string[]): Does {
	if (name === undefined) return NOTHING;
	if ([name, ...args].some((word) => SUBSTITUTION.test(word))) return WORKS;
	switch (name) {
		case "nohup":
			return program(args);
		case "env":
			return program(args.slice(args.findIndex((arg) => !arg.includes("=") && !arg.startsWith("-"))));
		case "timeout":
			return most([WAITS, program(args.slice(args.findIndex((arg) => !arg.startsWith("-")) + 1))]);
		case "bash":
		case "sh": {
			const at = args.indexOf("-c");
			return at === -1 || args[at + 1] === undefined ? WORKS : script(args[at + 1]!);
		}
		case "sleep":
		case "wait":
			return WAITS;
		case "read":
			return args.some((arg) => arg.startsWith("-t")) ? WAITS : NOTHING;
		default:
			return IDLE.has(name) ? NOTHING : WORKS;
	}
}

/**
 * The longest time `command` can spend in `sleep` in the foreground, in seconds: a loop counts as often as it can run, a
 * loop that waits for something with no bound as forever, a script `bash -c` runs as if written here, at most as long as
 * a `timeout` before it. What runs in the background (`&`) until a `wait`, heredocs, other quoted strings and a sleep of a length that
 * isn't written out count nothing. A command that can't be read: 0.
 */
export function sleeps(command: string): number {
	try {
		const script = parse(command);
		return script.errors?.length ? 0 : list(script.commands);
	} catch {
		// What can't be read isn't refused: bash says what is wrong with it.
		return 0;
	}
}

/** Statements one after the other; what runs in the background counts only once a `wait` waits for it. */
function list(statements: readonly Statement[]): number {
	let sum = 0;
	let behind = 0;
	for (const { command, background } of statements) {
		if (background) behind = Math.max(behind, node(command));
		else if (waits(command)) {
			sum += behind + node(command);
			behind = 0;
		} else sum += node(command);
	}
	return sum;
}

/** Whether `n` starts with `wait`, as in `wait "$pid" && cat out`. */
const waits = (n: PipelineNode | AndOr): boolean =>
	n.type === "Command"
		? n.name?.value === "wait"
		: (n.type === "AndOr" || n.type === "Pipeline") && n.commands[0] !== undefined && waits(n.commands[0]);

const body = ({ commands }: CompoundList) => list(commands);

function node(n: PipelineNode | AndOr): number {
	switch (n.type) {
		case "Command":
			return n.name === undefined
				? 0
				: run([n.name.value, ...n.args.map((arg) => (arg.type === "Word" ? arg.value : arg.text))]);
		case "AndOr":
			return n.commands.reduce((sum, c) => sum + node(c), 0);
		case "Pipeline":
			return Math.max(0, ...n.commands.map(node));
		case "Negation":
		case "Time":
			return n.command === undefined ? 0 : node(n.command);
		case "Redirected":
			return node(n.command);
		case "Subshell":
		case "BraceGroup":
			return body(n.body);
		case "If":
			return (
				body(n.clause) +
				Math.max(body(n.then), n.else === undefined ? 0 : n.else.type === "If" ? node(n.else) : body(n.else))
			);
		case "Case":
			return Math.max(0, ...n.items.map((item) => body(item.body)));
		case "For":
		case "Select":
			return times(n.wordlist === undefined ? undefined : count(n.wordlist), body(n.body));
		case "ArithmeticFor":
			return times(counted(n), body(n.body));
		case "While":
			return times(undefined, body(n.clause) + body(n.body));
		default:
			// A function only defined, a coprocess (in the background), `[[ ]]` and `(( ))` sleep nothing.
			return 0;
	}
}

/** How long the program `words` names sleeps: `sleep`, `bash -c '…'`, and either one after `timeout`, `nohup` or `env`. */
function run([name, ...args]: readonly string[]): number {
	switch (name) {
		case "sleep":
			return args.reduce((sum, arg) => sum + duration(arg), 0);
		case "bash":
		case "sh": {
			const script = args.indexOf("-c");
			return script === -1 || args[script + 1] === undefined ? 0 : sleeps(args[script + 1]!);
		}
		case "nohup":
			return run(args);
		case "env":
			return run(args.slice(args.findIndex((arg) => !arg.includes("=") && !arg.startsWith("-"))));
		case "timeout": {
			const at = args.findIndex((arg) => !arg.startsWith("-"));
			if (at === -1) return 0;
			return Math.min(duration(args[at]!) || Number.POSITIVE_INFINITY, run(args.slice(at + 1)));
		}
		default:
			return 0;
	}
}

/** A loop's sleep: `runs` times `each`, forever where the number of runs isn't known. */
const times = (runs: number | undefined, each: number) =>
	each === 0 ? 0 : runs === undefined ? Number.POSITIVE_INFINITY : runs * each;

/** How often `for ((i = a; i < b; i++))` runs, with `<=`, `+= n` and the like; `undefined` for any other. */
function counted({ initialize, test, update }: ArithmeticFor): number | undefined {
	const number = (e: ArithmeticExpression | undefined) =>
		e?.type === "ArithmeticWord" && /^\d+$/.test(e.value) ? Number(e.value) : undefined;
	if (initialize?.type !== "ArithmeticBinary" || initialize.operator !== "=") return undefined;
	if (test?.type !== "ArithmeticBinary" || !["<", "<="].includes(test.operator)) return undefined;
	const from = number(initialize.right);
	const to = number(test.right);
	const by =
		update?.type === "ArithmeticUnary" && update.operator === "++"
			? 1
			: update?.type === "ArithmeticBinary" && update.operator === "+="
				? number(update.right)
				: undefined;
	if (from === undefined || to === undefined || !by) return undefined;
	return Math.max(0, Math.ceil((to - from + (test.operator === "<=" ? 1 : 0)) / by));
}

/** How many words a `for` list stands for; `undefined` where it depends on what runs (`$(ls)`, `"$@"`, `*.png`). */
function count(words: readonly Word[]): number | undefined {
	let sum = 0;
	for (const { text } of words) {
		const range = /^\{(-?\d+)\.\.(-?\d+)(?:\.\.(-?\d+))?\}$/.exec(text);
		const seq = /^\$\(seq(?:\s+(-?\d+))?(?:\s+(-?\d+))?\s+(-?\d+)\)$/.exec(text);
		if (range) sum += Math.floor(Math.abs(Number(range[2]) - Number(range[1])) / Math.abs(Number(range[3] ?? 1))) + 1;
		else if (seq) {
			const [from, by, to] = seq[2] === undefined ? [seq[1] ?? 1, 1, seq[3]] : [seq[1], seq[2], seq[3]];
			sum += Math.max(0, Math.floor((Number(to) - Number(from)) / Number(by)) + 1);
		} else if (/[$*?[`]/.test(text)) return undefined;
		else sum += 1;
	}
	return sum;
}

/** Seconds of one of `sleep`'s arguments (`5`, `0.2`, `2m`, `infinity`); 0 where it isn't written out. */
function duration(text: string): number {
	if (text === "infinity") return Number.POSITIVE_INFINITY;
	const match = /^(\d+(?:\.\d+)?|\.\d+)([smhd]?)$/.exec(text);
	if (!match) return 0;
	return Number(match[1]) * { "": 1, s: 1, m: 60, h: 3600, d: 86400 }[match[2] as "" | "s" | "m" | "h" | "d"];
}
