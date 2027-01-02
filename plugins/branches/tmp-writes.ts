// Whether a command an agent wrote puts something under a literal /tmp: the machine's shared /tmp, often a small tmpfs,
// where nothing removes it with the branch (`scratch-in-tmpdir` in `./rules.ts`). Reading there, and removing, is fine.
/** One simple command: its words as bash would pass them, and the files its output goes to. */
type Simple = { readonly words: readonly string[]; readonly outputs: readonly string[] };

/** Programs whose every path argument is written: made, touched, appended to. */
const MAKERS = new Set(["mkdir", "touch", "tee", "mktemp", "truncate"]);

/** Programs whose last argument is where they write (`cp a b /tmp/x`), or whose `-t` names it. */
const COPIERS = new Set(["cp", "mv", "rsync", "ln", "install", "scp"]);

/** Long options whose value is where output goes, for any program (`npm --prefix`, `--out-dir`, a browser's profile). */
const OUTPUTS = new Set([
	"--out",
	"--output",
	"--outdir",
	"--out-dir",
	"--output-dir",
	"--prefix",
	"--dest",
	"--destination",
	"--target-directory",
	"--user-data-dir",
]);

/** Short options that name where output goes, only for the programs where they do: elsewhere they mean other things (`grep -o`, `git -C`). */
const SHORT_OUTPUTS: ReadonlyMap<string, readonly string[]> = new Map([
	["curl", ["-o"]],
	["wget", ["-O", "-P"]],
	["gcc", ["-o"]],
	["g++", ["-o"]],
	["cc", ["-o"]],
	["clang", ["-o"]],
	["go", ["-o"]],
	["rustc", ["-o"]],
	["unzip", ["-d"]],
]);

/** What, run in /tmp, writes there: a clone, an install, an unpacking, a download. */
const INSTALLS =
	/^(?:git (?:clone|init|worktree)|(?:npm|pnpm|yarn|bun) (?:install|i|ci|add|init|create|pack)|pip3? install|uv (?:pip|venv|init)|cargo (?:new|init|install)|tar [^|;&]*x\w*|unzip|wget|curl .*-[oO]|mkdir|touch|tee|cp|mv|rsync)\b/;

/** What runs a program for another (`sudo`, `env X=1`, `timeout 60`), skipped to find that program. */
const RUNNERS = new Set(["sudo", "env", "nohup", "command", "exec", "nice", "timeout", "time"]);

/** Words of bash's own before a command: `if x; then mkdir …`. */
const KEYWORDS = new Set(["if", "then", "else", "elif", "do", "while", "until", "!", "time"]);

/** The longest command that is read: beyond it, it passes unread. */
const LONGEST = 10_000;

const isTmp = (path: string) => path === "/tmp" || path.startsWith("/tmp/");

/** The program of `words` and its arguments, past whatever runs it for another. */
function program(words: readonly string[]): readonly string[] {
	// Variables set for it come first.
	let at = words.findIndex((word) => !/^[A-Za-z_]\w*=/.test(word) && !KEYWORDS.has(word));
	if (at === -1) return [];
	while (at < words.length && RUNNERS.has(words[at]!)) {
		at++;
		while (at < words.length && (words[at]!.startsWith("-") || words[at]!.includes("=") || /^\d/.test(words[at]!)))
			at++;
	}
	return words.slice(at);
}

/** Whether `args` of program `name` write under /tmp, by the program or by an option naming where output goes. */
function writes(name: string, args: readonly string[]): boolean {
	const values = args.map((arg) => (arg.startsWith("-") && arg.includes("=") ? arg.slice(arg.indexOf("=") + 1) : arg));
	if (MAKERS.has(name)) return values.some(isTmp);
	const paths = args.filter((arg) => !arg.startsWith("-"));
	if (COPIERS.has(name) && paths.length >= 2 && isTmp(paths.at(-1)!)) return true;
	if (COPIERS.has(name) && args.some((arg, at) => arg === "-t" && isTmp(args[at + 1] ?? ""))) return true;
	if (name === "git" && ["clone", "worktree", "init"].includes(args[0] ?? "") && paths.slice(1).some(isTmp))
		return true;
	// Only an extraction writes where `-C` points; a new archive reads from there.
	const extracts = name === "tar" && args.some((arg, at) => arg === "--extract" || extracting(arg, at));
	const shorts = [...(SHORT_OUTPUTS.get(name) ?? []), ...(extracts ? ["-C", "--directory"] : [])];
	return args.some((arg, at) => {
		const [option, value] = arg.includes("=")
			? [arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)]
			: [arg, args[at + 1] ?? ""];
		// `-o/tmp/x`, written without a space.
		if (shorts.some((short) => short.length === 2 && arg.startsWith(short) && isTmp(arg.slice(2)))) return true;
		return (OUTPUTS.has(option) || shorts.includes(option)) && isTmp(value);
	});
}

/** Whether tar's argument `arg`, at `at`, is a cluster of short options with `x`: up to `f`, whose value the rest is. */
function extracting(arg: string, at: number): boolean {
	const cluster = arg.startsWith("-") && !arg.startsWith("--") ? arg.slice(1) : at === 0 ? arg : "";
	const f = cluster.indexOf("f");
	return (
		/^[a-zA-Z]*$/.test(cluster.slice(0, f === -1 ? undefined : f)) &&
		cluster.slice(0, f === -1 ? undefined : f).includes("x")
	);
}

/** Where the substitution that opens at `at` (the parenthesis of `$(`, or a backtick) closes, or the end. */
function closing(command: string, at: number): number {
	if (command[at] === "`") {
		const close = command.indexOf("`", at + 1);
		return close === -1 ? command.length : close;
	}
	let depth = 1;
	for (let i = at + 1; i < command.length; i++) {
		if (command[i] === "(") depth++;
		else if (command[i] === ")" && --depth === 0) return i;
	}
	return command.length;
}

/**
 * The simple commands of `command` in the order they are written, as far as a plain reading finds them: quotes and
 * escapes, `;`, `&`, `|`, newlines, parentheses and substitutions end one, redirections give its outputs, and a heredoc's
 * body is left out, since it is text and no command. What a variable or a glob stands for isn't known.
 */
function simples(command: string): Simple[] {
	const found: Simple[] = [];
	let words: string[] = [];
	let outputs: string[] = [];
	let word: string | undefined;
	/** What the next word is: an output's target, another redirection's, or a heredoc's end. */
	let next: "word" | "output" | "input" | "heredoc" = "word";
	/** The heredocs the line asks for: their end, and whether it may stand after tabs (`<<-`). */
	const heredocs: { end: string; tabs: boolean }[] = [];
	let tabs = false;
	const endWord = () => {
		if (word === undefined) return;
		if (next === "output") outputs.push(word);
		else if (next === "heredoc") heredocs.push({ end: word, tabs });
		else if (next === "word") words.push(word);
		next = "word";
		word = undefined;
	};
	const endCommand = () => {
		endWord();
		if (words.length > 0 || outputs.length > 0) found.push({ words, outputs });
		words = [];
		outputs = [];
	};
	for (let at = 0; at < command.length; at++) {
		const c = command[at]!;
		if (c === "\\") {
			// A backslash before a newline joins the lines.
			if (command[at + 1] !== "\n") word = (word ?? "") + (command[at + 1] ?? "");
			at++;
		} else if (c === "'") {
			const close = command.indexOf("'", at + 1);
			word = (word ?? "") + command.slice(at + 1, close === -1 ? undefined : close);
			at = close === -1 ? command.length : close;
		} else if (c === '"') {
			let text = "";
			for (at++; at < command.length && command[at] !== '"'; at++) {
				const d = command[at]!;
				if (d === "\\" && at + 1 < command.length) {
					if (command[++at] !== "\n") text += command[at];
				} else if (d === "`" || (d === "$" && command[at + 1] === "(")) {
					// What runs in it runs all the same; the word takes its place unread.
					const close = closing(command, d === "$" ? at + 1 : at);
					found.push(...simples(command.slice(d === "$" ? at + 2 : at + 1, close)));
					at = close;
				} else text += d;
			}
			word = (word ?? "") + text;
		} else if (c === "#" && word === undefined) {
			const end = command.indexOf("\n", at);
			at = (end === -1 ? command.length : end) - 1;
		} else if (c === " " || c === "\t") endWord();
		else if (c === "\n") {
			endCommand();
			// A heredoc's body follows the line that asked for it, up to the line of its end.
			for (const { end, tabs } of heredocs.splice(0)) {
				let line = at + 1;
				for (;;) {
					const stop = command.indexOf("\n", line);
					const text = command.slice(line, stop === -1 ? undefined : stop);
					line = stop === -1 ? command.length : stop + 1;
					if ((tabs ? text.replace(/^\t+/, "") : text) === end || stop === -1) break;
				}
				at = line - 1;
			}
		} else if (c === ">" || (c === "&" && command[at + 1] === ">")) {
			// A number right before it is the descriptor it redirects.
			if (word !== undefined && /^\d+$/.test(word)) word = undefined;
			endWord();
			at += c === "&" ? 1 : 0;
			while (command[at + 1] === ">" || command[at + 1] === "|") at++;
			const duplicate = /^&\d*-?(?=[\s;|&)]|$)/.exec(command.slice(at + 1));
			if (duplicate) at += duplicate[0].length;
			else next = "output";
		} else if (c === "<") {
			if (word !== undefined && /^\d+$/.test(word)) word = undefined;
			endWord();
			if (command.startsWith("<<<", at)) at += 2;
			else if (command.startsWith("<<", at)) {
				tabs = command[at + 2] === "-";
				at += tabs ? 2 : 1;
				next = "heredoc";
				continue;
			}
			next = "input";
		} else if (c === ";" || c === "&" || c === "|" || c === "(" || c === ")" || c === "`" || c === "{" || c === "}")
			endCommand();
		else if (c === "$" && command[at + 1] === "(") {
			endCommand();
			at++;
		} else word = (word ?? "") + c;
	}
	endCommand();
	return found;
}

/** The program that writes under a literal /tmp in `command`, or `undefined`; one that can't be read passes. */
export function tmpWriter(command: string): string | undefined {
	if (!command.includes("/tmp") || command.length > LONGEST) return undefined;
	let inTmp = false;
	for (const { words, outputs } of simples(command)) {
		const [name = "", ...args] = program(words);
		if (outputs.some(isTmp)) return name || "a redirection";
		if (name === "cd" || name === "pushd") {
			inTmp = isTmp(args.find((arg) => !arg.startsWith("-")) ?? "");
			continue;
		}
		if (inTmp && (INSTALLS.test([name, ...args].join(" ")) || outputs.some((path) => !path.startsWith("/"))))
			return `${name} in /tmp`;
		if (name !== "" && writes(name, args)) return name;
	}
	return undefined;
}
