// Reads one answer at a time with a voice of this device. A voice that a browser gets from its maker's server is left
// alone: it would send the answer there.

/** Sentences are spoken one by one: some browsers fall silent in a long one. */
const PIECE = 240;

let reader: object | undefined;
/** Which reading is under way: the one before still tells its end. */
let run = 0;
const watchers = new Set<() => void>();
const now = (next: object | undefined) => {
	reader = next;
	for (const changed of watchers) changed();
};

export const watchReader = (changed: () => void) => {
	watchers.add(changed);
	return () => void watchers.delete(changed);
};
/** Who is reading: what `read` was called for. */
export const currentReader = () => reader;

/** Reads `markdown` for `by`, in place of what is being read. `false`: this device has no voice. */
export function read(by: object, markdown: string): boolean {
	const voice = ownVoice();
	if (voice === undefined) return false;
	speechSynthesis.cancel();
	now(by);
	const pieces = piecesOf(spoken(markdown));
	const mine = ++run;
	const done = () => {
		if (run === mine) stop(by);
	};
	if (pieces.length === 0) done();
	pieces.forEach((piece, at) => {
		const utterance = new SpeechSynthesisUtterance(piece);
		utterance.voice = voice;
		utterance.lang = voice.lang;
		utterance.onerror = done;
		if (at === pieces.length - 1) utterance.onend = done;
		speechSynthesis.speak(utterance);
	});
	return true;
}

export function stop(by: object): void {
	if (reader !== by) return;
	now(undefined);
	speechSynthesis.cancel();
}

/** A voice on this device: the person's default, else one of their language, else any. */
function ownVoice(): SpeechSynthesisVoice | undefined {
	const own = speechSynthesis.getVoices().filter(({ localService }) => localService);
	const language = navigator.language.slice(0, 2);
	return own.find((voice) => voice.default) ?? own.find(({ lang }) => lang.startsWith(language)) ?? own[0];
}

/** What of an answer is worth hearing: its words, without code blocks, addresses and signs. */
function spoken(markdown: string): string {
	return markdown
		.replace(/^[ \t]*(```|~~~)[^\n]*\n[\s\S]*?(^[ \t]*\1[^\n]*$|$(?![\s\S]))/gm, "")
		.replace(/^[ \t]*\|?[ \t:|-]+\|[ \t:|-]*$/gm, "")
		.replace(/^[ \t]*\|(.*)\|[ \t]*$/gm, (_, cells: string) => cells.split("|").join(", "))
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/https?:\/\/\S+/g, "")
		.replace(/`([^`\n]*)`/g, "$1")
		.replace(/^[ \t]*(?:#{1,6}|[-*+>]|\d+[.)])[ \t]+/gm, "")
		.replace(/(\*\*|__|\*|~~)(\S(?:.*?\S)?)\1/g, "$2")
		.trim();
}

/** `text` in pieces of whole sentences; a line ends one too. */
function piecesOf(text: string): string[] {
	const pieces: string[] = [];
	for (const line of text.split(/\n+/)) {
		let piece = "";
		for (const sentence of line.match(/[^.!?]+(?:[.!?]+|$)/g) ?? []) {
			if (piece !== "" && piece.length + sentence.length > PIECE) {
				pieces.push(piece.trim());
				piece = "";
			}
			piece += sentence;
		}
		if (/[\p{L}\p{N}]/u.test(piece)) pieces.push(piece.trim());
	}
	return pieces;
}
