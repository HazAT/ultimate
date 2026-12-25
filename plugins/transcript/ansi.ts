// What a tool printed, in the runs of one colour that its escape codes ask for. Every other control character goes. With
// Chord 1.10 a command's output comes without its codes, with 1.11 it has them; what a script returns may hold some with either.
export type Run = { readonly text: string; readonly look: Look };
/** A colour is one of the 16 by its number, or a CSS colour. */
type Look = {
	readonly color?: number | string;
	readonly ground?: number | string;
	readonly bold?: true;
	readonly faint?: true;
	readonly italic?: true;
	readonly underline?: true;
};

const ESC = String.fromCharCode(27);
const code = (from: number, to = from) => `${String.fromCharCode(from)}-${String.fromCharCode(to)}`;
/** A colour's sequence (its numbers caught), any other sequence, or a control character but tab and line feed. */
const CONTROLS = new RegExp(
	[
		String.raw`${ESC}\[([0-9;]*)m`,
		String.raw`${ESC}\[[0-?]*[ -/]*(?:[@-~]|$)`,
		String.raw`${ESC}\][\s\S]*?(?:${String.fromCharCode(7)}|${ESC}\\|$)`,
		String.raw`${ESC}[PX^_][\s\S]*?(?:${ESC}\\|$)`,
		`${ESC}[ -/]*[0-~]?`,
		`[${code(0, 8)}${code(11, 31)}${code(127, 159)}]`,
	].join("|"),
	"g",
);

export function ansiRuns(output: string): readonly Run[] {
	const runs: Run[] = [];
	let look: Look = {};
	let text = "";
	let from = 0;
	for (const found of output.matchAll(CONTROLS)) {
		text += output.slice(from, found.index);
		from = found.index + found[0].length;
		if (found[1] === undefined) continue;
		if (text !== "") runs.push({ text, look });
		text = "";
		look = after(look, found[1].split(";").map(Number));
	}
	text += output.slice(from);
	if (text !== "") runs.push({ text, look });
	return runs;
}

function after(before: Look, numbers: readonly number[]): Look {
	let look = before;
	for (let at = 0; at < numbers.length; at++) {
		const n = numbers[at]!;
		if (n === 0) look = {};
		else if (n === 1) look = { ...look, bold: true };
		else if (n === 2) look = { ...look, faint: true };
		else if (n === 3) look = { ...look, italic: true };
		else if (n === 4) look = { ...look, underline: true };
		else if (n === 22) look = without(look, "bold", "faint");
		else if (n === 23) look = without(look, "italic");
		else if (n === 24) look = without(look, "underline");
		else if (n === 39) look = without(look, "color");
		else if (n === 49) look = without(look, "ground");
		else if (n === 38 || n === 48) {
			const [mode, ...rest] = numbers.slice(at + 1, at + 5);
			const value =
				mode === 5 ? indexed(rest[0]) : mode === 2 ? `rgb(${rest.slice(0, 3).map(channel).join(" ")})` : undefined;
			at += mode === 5 ? 2 : mode === 2 ? 4 : 0;
			if (value !== undefined) look = { ...look, [n === 38 ? "color" : "ground"]: value };
		} else {
			const bright = n >= 90 ? 8 : 0;
			const base = n - (bright === 0 ? 30 : 90);
			if (base >= 0 && base < 8) look = { ...look, color: base + bright };
			else if (base >= 10 && base < 18) look = { ...look, ground: base - 10 + bright };
		}
	}
	return look;
}

const without = (look: Look, ...names: (keyof Look)[]): Look =>
	Object.fromEntries(Object.entries(look).filter(([name]) => !names.includes(name as keyof Look)));

const channel = (value: number | undefined) => Math.min(255, value || 0);

/** One of the 256 colours: the 16, a cube of six steps a side, then greys. */
function indexed(n = 0): number | string {
	if (n < 16) return n;
	if (n > 231) return `rgb(${[8, 8, 8].map((base) => channel(base + (n - 232) * 10)).join(" ")})`;
	const step = (value: number) => (value === 0 ? 0 : 55 + value * 40);
	const at = n - 16;
	return `rgb(${[Math.floor(at / 36), Math.floor(at / 6) % 6, at % 6].map(step).join(" ")})`;
}
