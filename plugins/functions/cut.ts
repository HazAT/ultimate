// What of a command or script goes to a model: how it is built, never the contents it carries. Bodies of heredocs, long and
// many-lined quoted texts and lists of them are cut out, with a note of how much was there. What can't be read for certain
// is cut from the first place on that could begin such a text.
import { Script } from "node:vm";
import { parse } from "unbash";

type Child = { readonly type: string; readonly pos: number; readonly end: number };
type Word = {
	readonly type: string;
	readonly value: string;
	readonly pos: number;
	readonly end: number;
	readonly parts?: readonly Child[];
};
type Ran = {
	readonly name?: Word;
	readonly args: readonly Word[];
	readonly redirects: unknown;
	readonly prefix: unknown;
};

/** Whether a command stands in `word`, as \`$(…)\` or in backticks. */
const holdsCommand = ({ parts = [] }: Partial<Word>): boolean =>
	parts.some((part) => part.type === "CommandExpansion" || holdsCommand(part as Partial<Word>));

/** A quoted text this long is content, not a name, a pattern or a flag. */
const LONG = 100;
/** How much quoted text stays in all, so that a file written in many short pieces doesn't get through. */
const QUOTED = 400;
/** The longest command that is read: the parser takes ever longer on nested braces. */
const READABLE = 10_000;

/** A piece of a text, by its offsets. `kept`: what stands in its place whatever its length. */
type Piece = {
	readonly start: number;
	readonly end: number;
	readonly kept?: string;
	/** It stands inside quotes that stay. */
	readonly bare?: boolean;
	/** Contents, however short. */
	readonly always?: boolean;
};

const note = (text: string): string => {
	const lines = text.replace(/\n$/, "").split("\n").length;
	return lines > 1 ? `[${lines} lines]` : `[${text.length} characters]`;
};

/** `text` with `bodies` cut out, and of its `quoted` texts the long ones; `mark` writes what stands there instead. */
function without(text: string, bodies: readonly Piece[], quoted: readonly Piece[], mark: (note: string) => string) {
	// A list of quoted texts counts as one: a file is written from its lines that way.
	const runs: Piece[] = [];
	for (const piece of [...quoted].sort(
		(a, b) => a.start - b.start || Number(b.kept !== undefined) - Number(a.kept !== undefined),
	)) {
		const last = runs.at(-1);
		// One inside another: what a shell is given counts whole.
		if (last !== undefined && piece.start < last.end) continue;
		const joined =
			last?.kept === undefined &&
			piece.kept === undefined &&
			last !== undefined &&
			/^[\s,+\\]*$/.test(text.slice(last.end, piece.start));
		if (joined) runs[runs.length - 1] = { ...last, end: piece.end, always: last.always || piece.always || false };
		else runs.push(piece);
	}
	let left = QUOTED;
	const cuts: (Piece & { readonly as: string })[] = bodies.map((body) => ({
		...body,
		as: `${note(text.slice(body.start, body.end))}\n`,
	}));
	for (const run of runs) {
		const said = text.slice(run.start, run.end);
		if (run.kept !== undefined) cuts.push({ ...run, as: run.kept });
		else if (run.always || said.length > LONG || said.includes("\n") || said.length > left)
			cuts.push({ ...run, as: run.bare ? note(said) : mark(note(said)) });
		else left -= said.length;
	}
	let cut = "";
	let at = 0;
	for (const { start, end, as } of cuts.sort((a, b) => a.start - b.start)) {
		if (start < at) continue;
		cut += text.slice(at, start) + as;
		at = end;
	}
	return cut + text.slice(at);
}

/** `text` up to the first place where a text of its own could begin. */
function headOf(text: string, begins: RegExp): string {
	const at = text.search(begins);
	const head = at < 0 ? text : text.slice(0, at);
	return head.length > LONG * 2 || at >= 0 ? `${head.slice(0, LONG * 2)} ${note(text.slice(head.length))}` : head;
}

/** The parts of a node of the parser's, those it reads only when asked for too. */
function partsOf(node: object): unknown[] {
	const kind = Object.getPrototypeOf(node);
	const lazy = kind === Object.prototype ? [] : Object.entries(Object.getOwnPropertyDescriptors(kind));
	return [
		...Object.values(node),
		...lazy.flatMap(([name, { get }]) => (get === undefined ? [] : [(node as Record<string, unknown>)[name]])),
	];
}

const QUOTES = new Set(["SingleQuoted", "DoubleQuoted", "AnsiCQuoted", "LocaleString"]);

/** Programs that are given a command in quotes. */
const SHELLS = new Set(["ssh", "bash", "sh", "zsh"]);
/** They run the program named after them. */
const WRAPPERS = new Set(["timeout", "sudo", "env", "nice", "nohup", "command", "exec", "stdbuf", "time", "xargs"]);
/** Programs whose words are contents: what they print goes into a file as often as not. */
const PRINTS = new Set(["echo", "printf"]);
/** Programs that are given a program in quotes, which may write anything. */
const RUNS = /^(?:python[\d.]*|node|deno|bun|ruby|perl|php)$/;

/** The shell command `command` without the contents it carries. */
export function cutCommand(command: string): string {
	const unread = () => headOf(command, /["'`\n]|<</);
	if (command.length > READABLE) return unread();
	const bodies: Piece[] = [];
	const quoted: Piece[] = [];
	/** The heredocs' markers. */
	const seen: Piece[] = [];
	/** Whether it prints or writes, so that a variable may hold contents. */
	const carries = /\b(?:echo|printf|tee)\b|<<<|>\s*[^&\s]/.test(command);
	/** `always`: what is quoted in it goes, however short. */
	const visit = (node: unknown, always = false): void => {
		if (typeof node !== "object" || node === null) return;
		if (Array.isArray(node)) {
			for (const each of node) visit(each, always);
			return;
		}
		const { type, pos, end, body, closing, delimiter, source, target } = node as Record<string, never>;
		// Inside escaped backticks positions count in a text of their own.
		if (source !== undefined) throw new Error("not one text");
		if (type === "HereDoc") {
			if (closing === undefined) throw new Error("unfinished");
			const span = (from: { pos: number; end: number }) => ({ start: from.pos, end: from.end });
			seen.push({ start: pos, end: span(delimiter).end }, span(closing));
			const cut = span(body);
			if (cut.end > cut.start) bodies.push(cut);
			return;
		}
		if (type === "HereString" && target !== undefined) {
			const { pos: start, end: last } = target as Word;
			seen.push({ start: pos, end: start });
			quoted.push({ start, end: last, always: true });
			return;
		}
		if (type === "Assignment") {
			// What is printed later may be set here.
			const { value } = node as { value?: Word };
			if (value?.type === "Word" && carries && value.end > value.pos && !holdsCommand(value))
				quoted.push({ start: value.pos, end: value.end, always: true });
			else visit(value, true);
			return;
		}
		if (type === "Command") {
			const { name, args, redirects, prefix } = node as unknown as Ran;
			const words = [name, ...args].map((word) => word?.value.split("/").at(-1) ?? "");
			// What a wrapper runs stands somewhere among its words.
			const programs = WRAPPERS.has(words[0]!) ? words : words.slice(0, 1);
			const prints = programs.some((each) => PRINTS.has(each));
			const always =
				prints ||
				programs.some((each) => RUNS.test(each)) ||
				(programs.includes("sed") && words.some((word) => /^(?:-\w*i|--in-place)/.test(word)));
			visit(name);
			visit(prefix);
			visit(redirects);
			// The words of a wrapped one that prints begin after its name.
			const from = words.findIndex((each) => PRINTS.has(each));
			for (const [at, word] of args.entries()) {
				const [only, more] = word.parts ?? [];
				if (prints && at >= from && !holdsCommand(word))
					quoted.push({ start: word.pos, end: word.end, always: true });
				else if (
					programs.some((each) => SHELLS.has(each)) &&
					only !== undefined &&
					more === undefined &&
					/^(Single|Double)Quoted$/.test(only.type)
				) {
					const said = command.slice(only.pos + 1, only.end - 1);
					const inner = only.type === "SingleQuoted" ? said : said.replace(/\\([$`"\\])/g, "$1");
					quoted.push({ start: only.pos, end: only.end, kept: `'${cutCommand(inner)}'` });
				} else if (prints && at >= from) visitPrinted(word);
				else visit(word, always);
			}
			return;
		}
		const { parts } = node as { parts?: readonly Child[] };
		if (type === "DoubleQuoted" && parts?.some((part) => part.type === "CommandExpansion")) {
			// Around commands, only the words between them can be contents.
			seen.push({ start: pos, end: pos + 1 }, { start: end - 1, end });
			for (const part of parts)
				if (part.type === "CommandExpansion") visit(part);
				else quoted.push({ start: part.pos, end: part.end, bare: true, always });
		} else if (QUOTES.has(type)) quoted.push({ start: pos, end, always });
		else for (const child of partsOf(node)) visit(child, always);
	};
	/** A printed word with commands in it: only those stay. */
	const visitPrinted = ({ parts = [] }: Word) => {
		for (const part of parts)
			if (part.type === "Literal") quoted.push({ start: part.pos, end: part.end, bare: true, always: true });
			else visit(part, true);
	};
	try {
		const script = parse(command);
		if (script.errors?.length) return unread();
		visit(script);
		// A quote or a heredoc that the parser didn't tell of could hold anything.
		const rest = command.split("");
		for (const { start, end } of [...seen, ...bodies, ...quoted]) rest.fill("", start, end);
		if (/(?<!\\)["']|(?<!<)<<(?!<)/.test(rest.join("").replace(/(^|\s)#[^\n]*/g, "$1"))) return unread();
	} catch {
		return unread();
	}
	return without(command, bodies, quoted, (words) => `'${words}'`);
}

/** Whether `code` is a script's body that can be read, which runs nothing of it. */
function compiles(code: string): boolean {
	// biome-ignore lint/plugin/empty-fallback: a body that doesn't compile is the answer this asks for.
	try {
		new Script(`(async () => {${code}\n})`);
		return true;
	} catch {
		return false;
	}
}

/** After these a slash begins a pattern; after a value it divides. */
const BEFORE_PATTERN = /(?:^|[(,=:[!&|?{;*%~^<>]|[^+]\+|[^-]-|(?:^|[^\w$.])(?:return|typeof|case|void|await|yield))$/;
/** After these it can be either. */
const UNCLEAR = /(?:[)}]|\+\+|--|(?:^|[^\w$])(?:in|of|do|else))$/;

type Literal = Piece & {
	/** The offsets of what a template fills in. */
	readonly filled: readonly Piece[];
};

/** The texts in `code`, comments and patterns read over; a throw where that isn't certain. */
function literalsOf(code: string): Literal[] {
	const found: Literal[] = [];
	let at = 0;
	const quote = (mark: string) => {
		const start = at++;
		while (code[at] !== mark) {
			if (at >= code.length || code[at] === "\n") throw new Error("unfinished text");
			at += code[at] === "\\" ? 2 : 1;
		}
		found.push({ start, end: ++at, filled: [] });
	};
	const template = () => {
		const start = at++;
		const filled: Piece[] = [];
		while (code[at] !== "`") {
			if (at >= code.length) throw new Error("unfinished template");
			if (code[at] === "$" && code[at + 1] === "{") {
				const from = at;
				at += 2;
				read("}");
				filled.push({ start: from, end: ++at });
			} else at += code[at] === "\\" ? 2 : 1;
		}
		found.push({ start, end: ++at, filled });
	};
	const pattern = () => {
		let inClass = false;
		for (at++; inClass || code[at] !== "/"; at++) {
			if (at >= code.length || code[at] === "\n") throw new Error("unfinished pattern");
			if (code[at] === "\\") at++;
			else if (code[at] === "[") inClass = true;
			else if (code[at] === "]") inClass = false;
		}
		at++;
	};
	/** Reads to `close` on this level, or to the end. */
	const read = (close?: "}") => {
		let depth = 0;
		/** The last of the code before, without comments. */
		let before = "";
		while (at < code.length) {
			const char = code[at]!;
			if (char === close && depth === 0) return;
			if (char === "{") depth++;
			if (char === "}") depth--;
			if (code.startsWith("//", at)) {
				const end = code.indexOf("\n", at);
				at = end < 0 ? code.length : end;
				continue;
			}
			if (code.startsWith("/*", at)) {
				const end = code.indexOf("*/", at);
				if (end < 0) throw new Error("unfinished comment");
				at = end + 2;
				continue;
			}
			const last = before.trimEnd();
			before = before.slice(-20) + char;
			if (char === '"' || char === "'") quote(char);
			else if (char === "`") template();
			else if (char === "/") {
				if (UNCLEAR.test(last) && /["'`]/.test(code.slice(at))) throw new Error("a pattern or a division");
				if (BEFORE_PATTERN.test(last)) {
					pattern();
					before = "a";
				} else at++;
			} else at++;
		}
		if (close !== undefined) throw new Error("unfinished");
	};
	read();
	return found;
}

/** The script `code` without the contents it carries; a command it runs is cut as a command. */
export function cutScript(code: string): string {
	const unread = () => headOf(code, /["'`\n]/);
	if (!compiles(code)) return unread();
	let literals: Literal[];
	try {
		literals = literalsOf(code);
	} catch {
		return unread();
	}
	// What a script that writes says anywhere may be what it writes; one that runs commands may build them of such texts.
	const own = literals.reduce((left, { start, end }) => {
		const said = code.slice(start, end);
		return /\s/.test(said) ? left.replace(said, "") : left;
	}, code);
	const writes = /\b(?:write|edit|append)\w*\b/i.test(own);
	const runs = /\bbash\b/.test(own);
	const quoted = literals.map(({ start, end, filled }): Piece => {
		const before = code.slice(Math.max(0, start - 20), start);
		if (!/\b(?:command|cmd)["']?\s*[:=]\s*$/.test(before)) {
			const isPath = /\bpath["']?\s*:\s*$/.test(before);
			return { start, end, always: !isPath && (writes || (runs && /\s/.test(code.slice(start, end)))) };
		}
		let command = "";
		let at = start + 1;
		for (const hole of filled) {
			command += `${code.slice(at, hole.start)}$VALUE`;
			at = hole.end;
		}
		command += code.slice(at, end - 1);
		command = command.replace(/\\(?:\r?\n|(.))/gs, (_, char = "") => ({ n: "\n", t: "\t" })[char as string] ?? char);
		return { start, end, kept: `\`${cutCommand(command).replace(/[\\`]|\$\{/g, "\\$&")}\`` };
	});
	const cut = without(code, [], quoted, (words) => `"${words}"`);
	// Were a text's end taken for its beginning, contents would now stand there as code.
	return compiles(cut) ? cut : unread();
}
