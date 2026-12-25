/** As much of a message as is looked at for its first words. */
const LOOKED = 2000;

/**
 * The start of `markdown` as plain words on one line, without the sender's `title` in front: messages often begin with it,
 * and the head says it already.
 */
export function firstWords(markdown: string, title = ""): string {
	const words = plain(markdown.slice(0, LOOKED));
	const named = plain(title);
	const start = words.replace(/^(?:branch )?["'“„«]*/i, "");
	// A title of one word may be just how the sentence begins.
	if (!named.includes(" ") || !start.toLowerCase().startsWith(named.toLowerCase())) return words;
	const rest = start.slice(named.length);
	// It ends within a word: another one than the title's.
	if (/^[\p{L}\p{N}]/u.test(rest)) return words;
	return rest.replace(/^["'”“»]*[\s:.,–—-]*/, "") || words;
}

/** The first sentence of `markdown` as a title: plain words, at most `max` characters. */
export function firstSentence(markdown: string, max = 160): string {
	const line = markdown.split("\n").map(plain).find(Boolean) ?? "";
	const [first] = new Intl.Segmenter(undefined, { granularity: "sentence" }).segment(line);
	const sentence = first?.segment.trim() ?? "";
	return sentence.length > max ? `${sentence.slice(0, max - 1)}…` : sentence;
}

const plain = (markdown: string) =>
	unmarked(
		markdown
			.replace(/^\s*(?:```.*|[-=*_]{3,}|\|?[\s:|-]+\|)$/gm, "")
			.replace(/^\s*(?:(?:#{1,6}|[-*+]|\d+[.)]|>)\s+)+(?:\[[ x]\]\s+)?/gim, ""),
	);

/** `text` on one line without the marks within a line; what looks like a list's number stays. */
export const unmarked = (text: string) =>
	text
		.replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")
		.replace(/\*\*|~~/g, "")
		// Not in `snake_case`, `*.ts` or `2 * 3`.
		.replace(/(^|[\s("'“„«])(\*|__?)(?=[^\s.])([^\n]*?\S)\2(?![\p{L}\p{N}])/gmu, "$1$3")
		.replace(/`/g, "")
		.replace(/\s+/g, " ")
		.trim();
