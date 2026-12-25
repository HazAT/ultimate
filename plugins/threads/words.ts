// What the agents read of a thread, and the name a thread gets from its first message.
import { unmarked } from "../shared/first-words.ts";
import type { BroughtData } from "./contract.ts";

const TITLE_LENGTH = 60;

/** Tells the agent of a new thread where it is. */
export function startText(by: string): string {
	return [
		"<thread>",
		`This is now a thread: a side conversation that ${escaped(by)} started from your last answer. You know everything up to there; the main conversation goes on, and neither sees what the other says from here on.`,
		"Answer here and report nothing to the main conversation: a person sends back what they want to keep.",
		"</thread>",
	].join("\n");
}

/** What the main agent reads of something sent from a thread. */
export function broughtText({ title, note, answer }: BroughtData): string {
	const from = `From the thread "${escaped(title || "New thread")}", a side conversation started from an earlier answer of yours. You have not seen the rest of it.`;
	return [from, note, answer === "" ? "" : `<thread-answer>\n${escaped(answer)}\n</thread-answer>`]
		.filter((part) => part !== "")
		.join("\n\n");
}

export function titleOf(said: string): string {
	const line = unmarked(said);
	const letters = [...line];
	return letters.length <= TITLE_LENGTH
		? line
		: `${letters
				.slice(0, TITLE_LENGTH - 1)
				.join("")
				.trimEnd()}…`;
}

/** `text` unable to end one of the blocks above. */
function escaped(text: string): string {
	return text.replace(/<(\/thread)/gi, "&lt;$1");
}
