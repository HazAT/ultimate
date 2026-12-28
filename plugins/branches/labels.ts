// What an open branch is told apart by wherever it shows: a label no other open one of its repository has, and a colour that
// comes again only once all are taken. Both are given at its start and stay.
import { unmarked } from "../shared/first-words.ts";
import { type BranchHue, LABEL_LENGTH, TITLE_LENGTH, TITLE_LIMIT } from "./contract.ts";

/** In the order they are given, neighbours far apart; drawn by `label.module.css`. None is a state's: red, amber, green, purple. */
export const HUES: readonly BranchHue[] = ["sky", "orange", "teal", "pink", "lime", "indigo", "sand", "plum"];

/** `asked`, or where that is empty or one of `taken`, the first words of `title`; numbered where those are taken too. */
export function labelFor(asked: string, title: string, taken: readonly string[]): string {
	const isFree = (label: string) => !taken.some((each) => each.toLowerCase() === label.toLowerCase());
	const plain = unmarked(asked);
	const wanted = plain.length > LABEL_LENGTH ? wordsOf(plain) : plain;
	if (wanted !== "" && isFree(wanted)) return wanted;
	const words = startOf(title);
	if (isFree(words)) return words;
	for (let number = 2; ; number++) {
		const label = `${words} ${number}`;
		if (isFree(label)) return label;
	}
}

/** `title`, or where it is longer than `TITLE_LIMIT`, its plain words that fit the sidebar's `TITLE_LENGTH`. */
export function titleFor(title: string): string {
	const plain = unmarked(title);
	return plain.length > TITLE_LIMIT ? wordsOf(plain, TITLE_LENGTH) : title;
}

/** As many whole words of `title` as a label holds, without an article before or a small word after them. */
function startOf(title: string): string {
	return wordsOf(unmarked(title).replace(/^(?:the|an?) (?=.)/i, ""));
}

/** As many whole words of `text` as fit `length` characters, without a small word or a comma after them. */
function wordsOf(text: string, length = LABEL_LENGTH): string {
	const cut = `${text} `.slice(0, length + 1);
	const words = cut.includes(" ") ? cut.slice(0, cut.lastIndexOf(" ")) : cut.slice(0, length);
	return words
		.replace(/(?: (?:the|an?|of|in|on|at|to|for|and|or|with|by|from|is|are|that|what|it))+$/i, "")
		.replace(/[\s,;:–—-]+$/, "");
}

/** The colour fewest of `open` have; of several the one whose turn it is after `last`, the one given last. */
export function hueFor(open: readonly BranchHue[], last: BranchHue | undefined): BranchHue {
	const start = last === undefined ? 0 : HUES.indexOf(last) + 1;
	const turns = HUES.map((_, at) => HUES[(start + at) % HUES.length]!);
	const uses = (hue: BranchHue) => open.filter((each) => each === hue).length;
	return turns.reduce((best, hue) => (uses(hue) < uses(best) ? hue : best));
}
