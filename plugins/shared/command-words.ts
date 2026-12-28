// What a command does, in few words, for a run's line and a command's card, and for what is worth a line of its own. One that can't be read stays as it is written.
import { type AndOr, type Command, type PipelineNode, parse, type Statement, type Word } from "unbash";

type Heredoc = {
	readonly body: string;
	readonly closing: string;
	/** The file it is written to, or a name that says its language ("heredoc.py"). */
	readonly file?: string;
};

export type CommandStep = {
	/** What joins it to the step before. */
	readonly operator?: "&&" | "||" | ";";
	readonly text: string;
	/** The programs of its pipeline, with their subcommand ("git status"); empty where none can be read. */
	readonly programs: readonly string[];
	readonly heredocs: readonly Heredoc[];
	/** The lines it stands on, the first and the last, counted from 1 as bash's `$LINENO` counts them. */
	readonly lines: readonly [number, number];
};

export type ReadCommand = {
	/** The folder a leading `cd` goes to, as written. */
	readonly directory?: string;
	/** What only prepares: a leading `cd <folder>` and `export NAME=…`. */
	readonly lead: readonly CommandStep[];
	/** What it does; never empty. */
	readonly steps: readonly CommandStep[];
	/** `steps` as written, from the first one on. */
	readonly rest: string;
	/** Whether the steps say all that is written: a comment between them is in none. */
	readonly whole: boolean;
};

/** The first line of `command`, without a leading `cd <folder> &&` or `export NAME=…`. */
export const commandWords = (command: string): string => firstLine(readCommand(command).rest);

const firstLine = (text: string) => text.trim().split("\n")[0]!.trim();

/** The line `offset` stands on, counted from 1. */
const lineAt = (text: string, offset: number) => text.slice(0, offset).split("\n").length;

/** The longest command that is read: the parser takes ever longer on nested braces, and it runs while the page draws. */
const LONGEST = 10_000;

export function readCommand(command: string): ReadCommand {
	const asWritten: ReadCommand = {
		lead: [],
		steps: [{ text: command, programs: [], heredocs: [], lines: [1, lineAt(command, command.length)] }],
		rest: command,
		whole: true,
	};
	if (command.length > LONGEST) return asWritten;
	try {
		const script = parse(command);
		if (script.errors?.length || script.source !== undefined) return asWritten;
		return read(command, script.commands) ?? asWritten;
	} catch {
		return asWritten;
	}
}

type Placed = CommandStep & { readonly node: PipelineNode; readonly end: number };

function read(command: string, statements: readonly Statement[]): ReadCommand | undefined {
	const steps: Placed[] = [];
	for (const statement of statements) {
		const list: AndOr | undefined = statement.command.type === "AndOr" ? statement.command : undefined;
		const nodes = list ? list.commands : [statement.command as PipelineNode];
		nodes.forEach((node, index) => {
			const operator = index > 0 ? list!.operators[index - 1] : steps.length > 0 ? ";" : undefined;
			const end = index === nodes.length - 1 ? statement.end : node.end;
			steps.push({
				...(operator ? { operator } : {}),
				text: command.slice(node.pos, end),
				programs: stages(node).map(stageLabel).filter(Boolean),
				heredocs: heredocs(command, node),
				lines: [lineAt(command, node.pos), lineAt(command, end)],
				node,
				end,
			});
		});
	}
	if (steps.length === 0) return undefined;
	let directory: string | undefined;
	let first = 0;
	// The last step always stays: a command that only goes somewhere is its own words.
	for (; first < steps.length - 1 && steps[first + 1]!.operator !== "||"; first++) {
		const { node } = steps[first]!;
		const folder = directory === undefined ? folderOf(node) : undefined;
		if (folder === undefined && !isExport(node)) break;
		directory ??= folder;
	}
	const bare = ({ node: _, end: __, ...step }: Placed): CommandStep => step;
	const [{ operator: _, ...start }, ...others] = steps.slice(first).map(bare) as [CommandStep, ...CommandStep[]];
	return {
		...(directory === undefined ? {} : { directory }),
		lead: steps.slice(0, first).map(bare),
		steps: [start, ...others],
		rest: command.slice(steps[first]!.node.pos),
		whole: ![...steps, undefined].some((step, index) =>
			command.slice(steps[index - 1]?.end ?? 0, step?.node.pos).includes("#"),
		),
	};
}

function folderOf(node: PipelineNode): string | undefined {
	if (node.type !== "Command" || node.name?.value !== "cd" || node.args.length !== 1 || node.redirects.length > 0)
		return undefined;
	const word = node.args[0] as Word;
	return word.value.startsWith("-") ? undefined : /[$`]/.test(word.text) ? word.text : word.value;
}

const isExport = (node: PipelineNode) =>
	node.type === "Command" &&
	node.name?.value === "export" &&
	node.args.length > 0 &&
	node.redirects.length === 0 &&
	node.args.every((word) => /^\w+=/.test(word.text));

const INTERPRETERS: Readonly<Record<string, string>> = {
	python: "heredoc.py",
	python3: "heredoc.py",
	node: "heredoc.js",
	bun: "heredoc.ts",
	deno: "heredoc.ts",
	tsx: "heredoc.ts",
	sqlite3: "heredoc.sql",
	psql: "heredoc.sql",
	bash: "heredoc.sh",
	sh: "heredoc.sh",
	ruby: "heredoc.rb",
};
const WRAPPERS = new Set(["timeout", "sudo", "env", "nice", "nohup", "command", "exec", "stdbuf"]);
const SUBCOMMANDS = new Set(["git", "pnpm", "npm", "yarn", "bun", "gh", "docker", "cargo", "go"]);
const RUNNERS = new Set(["exec", "dlx", "run", "x"]);
const COMPOUNDS: Readonly<Record<string, string>> = { Subshell: "( )", BraceGroup: "{ }" };

function unwrapped(command: Command): string[] {
	const words = [command.name, ...command.args].map((word) =>
		word?.type === "Word" ? word.value : (word?.text ?? ""),
	);
	let index = 0;
	while (WRAPPERS.has(words[index] ?? "")) {
		index++;
		while (/^(-|\d|\w+=)/.test(words[index] ?? "")) index++;
	}
	return words.slice(index);
}

function label(command: Command): string {
	const [name = "", ...args] = unwrapped(command);
	if (!SUBCOMMANDS.has(name)) return name;
	const [sub, next] = args.filter((arg, index) => !arg.startsWith("-") && args[index - 1] !== "-C");
	if (!sub) return name;
	return RUNNERS.has(sub) && next ? `${name} ${sub} ${next}` : `${name} ${sub}`;
}

const stages = (node: PipelineNode): PipelineNode[] => (node.type === "Pipeline" ? [...node.commands] : [node]);

function stageLabel(node: PipelineNode): string {
	switch (node.type) {
		case "Command":
			return label(node);
		case "Redirected":
			return stageLabel(node.command);
		case "Time":
		case "Negation":
			return node.command ? stageLabel(node.command) : "";
		case "Pipeline":
			return node.commands.map(stageLabel).filter(Boolean).join(" | ");
		case "Function":
			return `${node.name.value}()`;
		default:
			return COMPOUNDS[node.type] ?? node.type.toLowerCase();
	}
}

function heredocs(source: string, node: PipelineNode): Heredoc[] {
	return stages(node).flatMap((stage) => {
		const command = stage.type === "Command" ? stage : undefined;
		const redirects = command?.redirects ?? (stage.type === "Redirected" ? stage.redirects : []);
		let target: string | undefined;
		for (const redirect of redirects)
			if (redirect.type === "Redirect" && redirect.operator.startsWith(">")) target ??= redirect.target?.value;
		const file = target ?? (command && INTERPRETERS[unwrapped(command)[0] ?? ""]);
		return redirects.flatMap((redirect) =>
			redirect.type === "HereDoc" && redirect.closing
				? [
						{
							body: redirect.body.text,
							closing: source.slice(redirect.closing.pos, redirect.closing.end),
							...(file ? { file } : {}),
						},
					]
				: [],
		);
	});
}
