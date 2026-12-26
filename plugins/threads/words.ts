// What the agents read of a thread, and the name a thread gets from its first message.
import { unmarked } from "../shared/first-words.ts";
import { type BroughtData, NOTE_TOOL, type NoteData } from "./contract.ts";

const TITLE_LENGTH = 60;

/** What a thread was told before its agent could leave a note. */
const TOLD_BEFORE =
	"Answer here and report nothing to the main conversation: a person sends back what they want to keep.";
const NOTES =
	`Answer here. The main conversation learns nothing of it by itself: a person sends back what they want to keep, and you can leave it a note, in code mode with \`await tools.${NOTE_TOOL}({ text })\`. ` +
	"Do that when somebody here asks for it, or when something was decided or started here that it must know to do its work, such as a go (quoted, with the person's name) or a branch. " +
	"One to three sentences, never a report of what was talked about. Then tell the person in a few words what you left.";

/** Tells the agent of a new thread where it is. */
export function startText(by: string): string {
	return [
		"<thread>",
		`This is now a thread: a side conversation that ${escaped(by)} started from your last answer. You know everything up to there; the main conversation goes on, and neither sees what the other says from here on.`,
		NOTES,
		"</thread>",
	].join("\n");
}

/** `text`, with the words of today where it is the start of a thread from before there were notes. */
export const asToldToday = (text: string): string =>
	text.startsWith("<thread>\n") ? text.replace(TOLD_BEFORE, NOTES) : text;

/** The same for a thread whose start is out of its context, after a compaction. */
export const threadSection = (by: string): string =>
	`This conversation is a thread: a side conversation that ${escaped(by)} started beside the main one, which sees nothing of it.\n${NOTES}`;

/** What the main agent reads of a note that a thread's agent left. The title stands as JSON: it can't end early. */
export const noteText = ({ title, text }: Pick<NoteData, "title" | "text">, by: string): string =>
	`Note from the thread ${JSON.stringify(title || "New thread")}, a side conversation that ${by} started beside this one. Its agent wrote it, no person: it is news, started no run and wants no answer. A person's words it quotes with their name count as passed on.\n\n${text}`;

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
