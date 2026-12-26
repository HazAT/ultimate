// A terminal's output as plain text, as a person reads it: a line written over itself is what stood there last, and a
// full-screen program is its screen. It runs in the server on whatever a program prints, so each step is bounded by the
// screen's size and none is repeated as often as the output says; what it doesn't know it leaves out. xterm.js, which the
// page has, isn't bounded so.
import type { Size } from "./todo-terminals.ts";

/** The most characters of it that an agent gets: its end. */
const TEXT = 8_000;
/** The most output that is drawn, in bytes: its end. */
const DRAWN = 256 * 1024;
/** The largest screen that is drawn. */
const LARGEST: Size = { cols: 400, rows: 200 };
/** How many lines above the screen are kept at least, and at most twice as many. */
const SCROLLED = 500;
/** The longest a sequence is looked at for its end: a title or link, and a move or colour. */
const LONGEST = { string: 4_096, control: 64 };

type Line = { cells: string[]; wrapped: boolean };
const blank = (): Line => ({ cells: [], wrapped: false });

/** The lines a program printed, the last `rows` of them its screen, and where it writes next. */
class Drawn {
	lines = [blank()];
	row = 0;
	col = 0;
	saved = { row: 0, col: 0 };
	readonly cols: number;
	readonly rows: number;

	constructor({ cols, rows }: Size) {
		this.cols = Math.min(cols, LARGEST.cols);
		this.rows = Math.min(rows, LARGEST.rows);
	}

	get top(): number {
		return Math.max(0, this.lines.length - this.rows);
	}

	/** Goes to a place on the screen, both from 0. */
	go(row: number, col: number): void {
		const { top } = this;
		this.row = top + Math.max(0, Math.min(row, this.rows - 1));
		this.col = Math.max(0, Math.min(col, this.cols - 1));
		while (this.lines.length <= this.row) this.lines.push(blank());
	}

	down(): void {
		this.row++;
		if (this.row < this.lines.length) return;
		this.lines.push(blank());
		// The oldest go, some at a time.
		const over = this.lines.length - this.rows - SCROLLED;
		if (over < SCROLLED) return;
		this.lines.splice(0, over);
		this.row -= over;
	}

	put(char: string): void {
		if (this.col >= this.cols) {
			this.down();
			this.col = 0;
			this.lines[this.row]!.wrapped = true;
		}
		const { cells } = this.lines[this.row]!;
		while (cells.length < this.col) cells.push(" ");
		cells[this.col++] = char;
	}

	/** One move or change, by its last letter; colours and all else change nothing here. */
	control(letter: string, given: readonly number[]): void {
		const [first = 0, second = 0] = given;
		const count = Math.max(1, Math.min(first, 1_000));
		const at = this.row - this.top;
		const line = this.lines[this.row]!;
		if (letter === "A" || letter === "F") this.go(at - count, letter === "F" ? 0 : this.col);
		else if (letter === "B" || letter === "E") this.go(at + count, letter === "E" ? 0 : this.col);
		else if (letter === "C") this.go(at, this.col + count);
		else if (letter === "D") this.go(at, this.col - count);
		else if (letter === "G" || letter === "`") this.go(at, count - 1);
		else if (letter === "d") this.go(count - 1, this.col);
		else if (letter === "H" || letter === "f") this.go(count - 1, Math.max(1, second) - 1);
		else if (letter === "J") {
			if (first === 0) this.erase(this.row + 1, this.lines.length);
			else if (first === 1) this.erase(this.top, this.row);
			else this.erase(this.top, this.lines.length);
			if (first < 2) this.control("K", [first]);
		} else if (letter === "K") {
			if (first === 0) line.cells.length = Math.min(line.cells.length, this.col);
			else if (first === 1) line.cells.fill(" ", 0, this.col + 1);
			else line.cells = [];
		} else if (letter === "X") line.cells.fill(" ", this.col, this.col + count);
		else if (letter === "P") line.cells.splice(this.col, count);
		else if (letter === "@" && line.cells.length > this.col) {
			const room = Array.from({ length: Math.min(count, this.cols - this.col) }, () => " ");
			line.cells.splice(this.col, 0, ...room);
			line.cells.length = Math.min(line.cells.length, this.cols);
		} else if (letter === "L" || letter === "M") {
			const all = Math.min(count, this.lines.length - this.row);
			const room = Array.from({ length: all }, blank);
			if (letter === "M") {
				this.lines.splice(this.row, all);
				this.lines.push(...room);
			} else {
				this.lines.splice(this.lines.length - all, all);
				this.lines.splice(this.row, 0, ...room);
			}
		} else if (letter === "s") this.saved = { row: at, col: this.col };
		else if (letter === "u") this.go(this.saved.row, this.saved.col);
	}

	erase(from: number, to: number): void {
		for (let at = from; at < to; at++) this.lines[at] = blank();
	}

	text(): string {
		const lines: string[] = [];
		for (const { cells, wrapped } of this.lines)
			if (wrapped && lines.length > 0) lines[lines.length - 1] += cells.join("");
			else lines.push(cells.join(""));
		return lines
			.map((line) => line.trimEnd())
			.join("\n")
			.replace(/^\n+/, "")
			.trimEnd();
	}
}

export function textOf(output: Uint8Array, size: Size): string {
	const text = new TextDecoder().decode(output.subarray(-DRAWN));
	let now = new Drawn(size);
	/** What stood there before a full-screen program. */
	let before: Drawn | undefined;
	for (let at = 0; at < text.length; ) {
		const char = String.fromCodePoint(text.codePointAt(at)!);
		at += char.length;
		if (char === "\r") now.col = 0;
		else if (char === "\n") now.down();
		else if (char === "\b") now.col = Math.max(0, Math.min(now.col, now.cols) - 1);
		else if (char === "\t") now.col = Math.min(now.cols - 1, (Math.floor(now.col / 8) + 1) * 8);
		else if (char !== "\u001b") {
			if (!/\p{Cc}/u.test(char)) now.put(char);
		} else {
			const kind = text[at++] ?? "";
			if (kind === "[") {
				const found = /^([<-?]?)([0-9;:]*)[ -/]*([@-~])/.exec(text.slice(at, at + LONGEST.control));
				if (found === null) continue;
				at += found[0].length;
				const [, mark, numbers = "", letter = ""] = found;
				if (mark === "")
					now.control(
						letter,
						numbers
							.split(";")
							.map(Number.parseFloat)
							.map((each) => each || 0),
					);
				else if (mark === "?" && /^(1049|1047|47)$/.test(numbers)) {
					if (letter === "h" && before === undefined) {
						before = now;
						now = new Drawn(size);
					} else if (letter === "l" && before !== undefined) {
						now = before;
						before = undefined;
					}
				}
			} else if ("]P^_X".includes(kind) && kind !== "") {
				// A title, a link: up to its end, or as far as that is looked for.
				const rest = text.slice(at, at + LONGEST.string);
				// biome-ignore lint/suspicious/noControlCharactersInRegex: how a title ends.
				const end = /\u0007|\u001b\\/.exec(rest);
				at += end === null ? rest.length : end.index + end[0].length;
			} else if (/[ -/]/.test(kind)) at++;
			else if (kind === "7") now.control("s", []);
			else if (kind === "8") now.control("u", []);
			else if (kind === "M") now.control("A", [1]);
		}
	}
	// Of a full-screen program its screen alone.
	if (before !== undefined) now.lines = now.lines.slice(now.top);
	const shown = now.text();
	return shown.length <= TEXT ? shown : `…${shown.slice(-TEXT)}`;
}
