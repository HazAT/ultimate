// What the agent reads (English: prompts are never translated).
import type { AskState, ClosedData } from "./contract.ts";
import { gist } from "./contract.ts";
import { type Question, replyLines } from "./questions.ts";

const AFTER = {
	replaced: "an earlier question of yours, which a newer one replaced",
	talked: "your question after all, though it was closed when somebody wrote in the chat",
	dismissed: "your question after all, though it was dismissed",
	expired: "your question after its time",
} as const;

/** Tells the agent who answered its question, and what. */
export function answeredText(
	{ name, reply, after }: Extract<AskState, { kind: "answered" }>,
	text: string,
	questions: readonly Question[],
): string {
	const who = name || "Somebody";
	const did = after === undefined ? `${who} answered` : `${who} answered ${AFTER[after]} (${gist(text, questions)})`;
	const [only] = reply.answers;
	if (questions.length === 1 && only !== undefined && reply.note === undefined)
		return `${did}: ${[only.answer].flat().join(", ")}`;
	const skipped = questions.filter(({ text }) => !reply.answers.some(({ question }) => question === text));
	const left =
		reply.answers.length > 0 && skipped.length > 0
			? [`Not answered: ${skipped.map(({ text }) => text).join("; ")}`]
			: [];
	return `${did}:\n${[...replyLines(reply, questions), ...left].join("\n\n")}`;
}

/** Tells the agent that its question closed without an answer on its card. */
export function closedText({ how, name, gist }: Pick<ClosedData, "name" | "gist"> & { readonly how: string }): string {
	if (how === "talked")
		return `${name || "Somebody"} wrote here instead of answering your question on its card, so it is closed: ${gist}\nIf what they wrote answers it, that is the answer: go on. If it doesn't and you still need the decision, ask anew before your turn ends; nobody sees the old one waiting any more.`;
	return how === "dismissed"
		? `${name || "Somebody"} dismissed your question: ${gist}\nDon't ask it again, in any words. Decide yourself and go on; if it asked for a go-ahead, you don't have it.`
		: `Nobody answered your question in time: ${gist}\nIf it asked for a go-ahead, you don't have it.`;
}

/** Reminds the agent of its open questions, as somebody wrote to it. */
export const openText = (open: readonly { readonly ask: string; readonly gist: string }[], withdraw: string): string =>
	[
		"Your questions that still wait for people here:",
		...open.map(({ ask, gist }) => `- ${gist} (request "${ask}")`),
		`People see each as waiting for them. If a message, also one passed on by another session, settled one, take it back now, in this turn: tools.${withdraw}({ request }).`,
	].join("\n");

/** A card as its agent wrote it: Pi Roam takes `null` for a field left out, and one value for a list of one. */
export type AskedCard = {
	readonly text: string;
	readonly questions: Question | readonly Question[];
	readonly images?: string | readonly string[] | null;
};

const listOf = <T>(value: T | readonly T[] | null | undefined) => [value ?? []].flat() as T[];

/** `card` in words, whole but for its pictures, of which it has the names, for whoever reads the chat later. */
export function cardText({ text, questions, images }: AskedCard): string {
	const asked = listOf(questions).map(({ text, kind, ref, options, scale, placeholder }, at) =>
		[
			`${ref ?? at + 1}. ${text} (${KINDS[kind]})`,
			...listOf(options).flatMap(({ key, label, detail, recommended, preview }) => [
				`- ${key ? `${key}. ` : ""}${label}${recommended ? " (recommended)" : ""}${detail ? `: ${detail}` : ""}`,
				...(preview ? [`Preview of "${label}":\n${preview}`] : []),
			]),
			...(scale ? [`From ${scale.min}${named(scale.low)} to ${scale.max}${named(scale.high)}`] : []),
			...(placeholder ? [`Its field says: ${placeholder}`] : []),
		].join("\n"),
	);
	const pictures = listOf(images).map((path) => `[picture ${path.split("/").at(-1)}]`);
	return [text, ...asked, ...pictures].join("\n\n");
}

const KINDS: Readonly<Record<Question["kind"], string>> = {
	choice: "one option",
	multi: "any options",
	confirm: "yes or no",
	text: "typed",
	scale: "a scale",
};

const named = (end: string | undefined) => (end ? ` (${end})` : "");
