// Takes apart what Hex's "Copy a capture as one file" puts on the clipboard (github.com/anomalyco/hex, `slim_zip.rs` and
// `docs/hex-annotation.md`, version 3.9.1). Anybody can name a file so: whatever isn't exactly that is `undefined` or throws, and stays an
// ordinary file. Hex stores its files without compressing them, and nothing else is read: so what comes out is never more than
// what went in. The names in the zip only find things in it; they never become a path.
import { pictureType, SAID_MAX, SHOTS_MAX, SIDE_MAX } from "./contract.ts";

export const ENDING = ".hexannotation.slim.zip";

export type Picture = { readonly name: string; readonly bytes: Uint8Array<ArrayBuffer>; readonly type: string };
export type Unpacked = {
	/** Hex's own text for an agent, whole. */
	readonly summary: string;
	readonly length: number;
	readonly said: string;
	readonly sheet: Picture | undefined;
	readonly shots: readonly {
		readonly picture: Picture;
		readonly at: number;
		readonly said: string;
		readonly drew: readonly { readonly shape: string; readonly on?: string }[];
	}[];
};

/** A recording has a dozen files. */
const ENTRIES_MAX = 200;
/** The most bytes of its manifest and its text: it is read while the page waits. Ten seconds of speech and drawing are 75 kB. */
const MANIFEST_MAX = 8 * 1024 * 1024;
const SUMMARY_MAX = 1024 * 1024;
const MARKS_MAX = 1000;
/** The most pixels of a picture, more than an 8K screen has: a small file can hold a huge one. */
const PIXELS_MAX = 40_000_000;

/** The files in the zip `bytes` by name. */
export function filesIn(bytes: Uint8Array<ArrayBuffer>): ReadonlyMap<string, Uint8Array<ArrayBuffer>> {
	// Reading past its end throws.
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const is = (at: number, signature: number) => {
		if (view.getUint32(at, true) !== signature) throw new Error("not a zip as Hex writes it");
	};
	const end = bytes.length - 22;
	is(end, 0x06054b50);
	const count = view.getUint16(end + 10, true);
	if (count > ENTRIES_MAX) throw new Error(`${count} files`);
	const files = new Map<string, Uint8Array<ArrayBuffer>>();
	let at = view.getUint32(end + 16, true);
	for (let entry = 0; entry < count; entry++) {
		is(at, 0x02014b50);
		const size = view.getUint32(at + 24, true);
		const name = view.getUint16(at + 28, true);
		if (view.getUint16(at + 10, true) !== 0 || view.getUint32(at + 20, true) !== size) throw new Error("compressed");
		const local = view.getUint32(at + 42, true);
		is(local, 0x04034b50);
		const from = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
		if (from + size > bytes.length) throw new Error("cut off");
		files.set(text(bytes.subarray(at + 46, at + 46 + name)), bytes.subarray(from, from + size));
		at += 46 + name + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
	}
	return files;
}

const text = (bytes: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(bytes);

type Json = { readonly [key: string]: unknown };
const record = (value: unknown): Json => (typeof value === "object" && value !== null ? (value as Json) : {});
const list = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);
const ms = (value: unknown) =>
	typeof value === "number" && Number.isFinite(value) ? Math.min(Math.max(0, Math.round(value)), 1e9) : 0;

/** `value` on one line, cut after `max` characters. */
export function line(value: unknown, max: number): string {
	// Runs of spaces aside, what is left out needn't be looked at.
	const whole =
		typeof value === "string"
			? value
					.slice(0, max * 4)
					.toWellFormed()
					.replace(/\s+/g, " ")
					.trim()
			: "";
	return whole.length > max ? `${whole.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, "")}…` : whole;
}

/** Whether the picture `bytes`, by what its head says, is small enough to be drawn. */
function drawable(bytes: Uint8Array, type: string): boolean {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const [width, height] = type === "image/png" ? [view.getUint32(16), view.getUint32(20)] : webpSize(view);
	return width > 0 && height > 0 && Math.max(width, height) <= SIDE_MAX && width * height <= PIXELS_MAX;
}

/** A WebP's width and height, in each of its three forms. */
function webpSize(view: DataView): readonly [number, number] {
	const form = view.getUint32(12);
	if (form === 0x56503820) return [view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff];
	if (form === 0x5650384c) {
		const bits = view.getUint32(21, true);
		return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
	}
	if (form === 0x56503858) return [(view.getUint32(24, true) & 0xffffff) + 1, (view.getUint32(26, true) >>> 8) + 1];
	return [0, 0];
}

/** The recording in the zip `bytes`; `undefined`: not one as this knows it. */
export function unpacked(bytes: Uint8Array<ArrayBuffer>): Unpacked | undefined {
	const files = filesIn(bytes);
	const manifest = files.get("annotation.json");
	const summary = files.get("summary.md");
	if (manifest === undefined || summary === undefined) return undefined;
	if (manifest.length > MANIFEST_MAX || summary.length > SUMMARY_MAX) return undefined;
	const { formatVersion, annotation: found } = record(JSON.parse(text(manifest)));
	const { id, durationMs, transcript, keyframes, note, marks, contactSheet, noScreen } = record(found);
	const { text: said } = record(transcript);
	if (formatVersion !== 1 || typeof id !== "string" || typeof durationMs !== "number") return undefined;
	if (typeof said !== "string" || typeof contactSheet !== "string") return undefined;
	if (!Array.isArray(keyframes) || keyframes.length > SHOTS_MAX) return undefined;
	// Hex says why there is no picture.
	if (keyframes.length === 0 && typeof noScreen !== "string") return undefined;
	const picture = (name: unknown): Picture | undefined => {
		const file = typeof name === "string" ? files.get(name) : undefined;
		const type = file && pictureType(file);
		return type && drawable(file, type) ? { name: name as string, bytes: file, type } : undefined;
	};
	const drawn = list(marks)
		.slice(0, MARKS_MAX)
		.map(record)
		.map(({ frame, shape, on }) => {
			const where = line(on, 200);
			return { frame, mark: { shape: line(shape, 40), ...(where && { on: where }) } };
		});
	const shots = [];
	for (const frame of keyframes.map(record)) {
		const taken = picture(frame.file);
		if (taken === undefined) return undefined;
		const drew = drawn.filter((each) => each.frame === frame.file).slice(0, 40);
		shots.push({
			picture: taken,
			at: ms(frame.t),
			said: line(frame.said, SAID_MAX),
			drew: drew.map(({ mark }) => mark),
		});
	}
	const sheet = picture(contactSheet);
	// Without a picture of the screen there is no overview either.
	if (sheet === undefined && shots.length > 0) return undefined;
	// One picture named again and again would go up again and again.
	const size = shots.reduce((sum, shot) => sum + shot.picture.bytes.length, sheet?.bytes.length ?? 0);
	if (size > bytes.length) return undefined;
	return {
		summary: text(summary),
		length: ms(durationMs),
		said: line(said, 300) || line(note, 300),
		sheet,
		shots,
	};
}
