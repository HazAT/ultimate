// The command a to-do's words ask people to run, where the agent wrote it there instead of giving it as `command`: then the
// card gets its Run key all the same. Plain words decide where they can; only where they can't, a small model picks it out
// (`contract.worker.ts`), and only what stands in the words word for word counts.
import { COMMAND_MAX } from "./todo-own.ts";

/** `none`: nothing in it is to be run; `unsure`: only a model can tell. */
export type Found = { readonly kind: "one"; readonly command: string } | { readonly kind: "none" | "unsure" };

/** A block of a shell, or of no language: one of another (`json`, `ts`) is something to read, not to run. */
const FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*(bash|sh|shell|zsh)?[ \t]*\n([\s\S]*?)\n {0,3}\1[ \t]*$/gm;
const ANY_FENCE = /^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n {0,3}\1[ \t]*$/gm;
/** Code in a line, as `sudo systemctl restart pi`. */
const SPAN = /(?<!`)`([^`\n]+)`(?!`)/g;
/** A program and something more: `Settings > Functions` and `ask_to_do({ … })` aren't. */
const COMMAND_LIKE = /^[a-z.~/][\w.~/-]*\s+\S/;
/** Words that ask for something to be run. */
const RUN = /\b(?:run|execute|type|enter|paste|terminal|shell|command|ausführen|eingeben|befehl)\b/i;

/**
 * The command `why` asks people to run, by plain words alone: one block of a shell is sure. Code in a line may as well be
 * something the agent itself will run, so that, or words such as "run", is for a model.
 */
export function plainCommand(why: string): Found {
	const shells = [...why.matchAll(FENCE)].filter(isShell);
	if (shells.length === 1) return one(withoutPrompts(shells[0]![3]!));
	if (shells.length > 1) return { kind: "unsure" };
	const prose = why.replace(ANY_FENCE, "");
	const spans = [...prose.matchAll(SPAN)].filter(([, code]) => COMMAND_LIKE.test(code!.trim()));
	return spans.length === 0 && !RUN.test(prose) ? { kind: "none" } : { kind: "unsure" };
}

/**
 * A model's pick counts only where each of its lines stands in `why` as written: as code, or in the words as a program with
 * something more.
 */
export function picked(why: string, answer: string): string | undefined {
	const command = withoutPrompts(answer.replace(/^`{3,}\w*\n?|\n?`{3,}$/g, "").replace(/^`([^`\n]+)`$/, "$1")).trim();
	if (command === "" || /^none\.?$/i.test(command) || command.length > COMMAND_MAX) return undefined;
	const code = new Set([
		...[...why.matchAll(SPAN)].map(([, span]) => span!.trim()),
		...[...why.matchAll(ANY_FENCE)].flatMap(([block]) =>
			withoutPrompts(block)
				.split("\n")
				.map((line) => line.trim()),
		),
	]);
	const lines = command
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line !== "");
	const stands = (line: string) => code.has(line) || (COMMAND_LIKE.test(line) && why.includes(line));
	return lines.every(stands) ? command : undefined;
}

/** Whether a command's own output may show a secret, so the agent gets only how it ended. */
export const showsSecret = (command: string) =>
	/(?:auth|login|log-?in|sign-?in|token|secret|passw|credential|api.?key|ssh-keygen|gpg|\.env\b|keyring|keychain)/i.test(
		command,
	);

/** What a model is given: the to-do as the agent wrote it. */
export const toDoText = (title: string, why: string) => `${title}\n\n${why}`;

function isShell([, , language, body]: RegExpMatchArray): boolean {
	if (language !== undefined) return true;
	// A block without a language is a command where its first line reads as one.
	return COMMAND_LIKE.test(withoutPrompts(body!).split("\n")[0]!.trim());
}

/** Without the `$ ` that shows a prompt in front of each line. */
const withoutPrompts = (text: string) => text.replace(/^[ \t]*\$[ \t]+/gm, "");

function one(command: string): Found {
	const trimmed = command.trim();
	return trimmed === "" || trimmed.length > COMMAND_MAX ? { kind: "unsure" } : { kind: "one", command: trimmed };
}
