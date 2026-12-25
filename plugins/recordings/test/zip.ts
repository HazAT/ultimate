// Made-up recordings, packed as Hex packs them.
import { crc32 } from "node:zlib";

type Files = Readonly<Record<string, Uint8Array | string>>;

/** A zip of `files`, stored; `method` lies about how. */
export function zip(files: Files | readonly (readonly [string, Uint8Array | string])[], method = 0) {
	const locals: Buffer[] = [];
	const central: Buffer[] = [];
	let at = 0;
	const entries = Array.isArray(files) ? files : Object.entries(files);
	for (const [name, content] of entries as readonly (readonly [string, Uint8Array | string])[]) {
		const data = Buffer.from(content as string);
		const path = Buffer.from(name);
		const local = Buffer.alloc(30);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(20, 4);
		local.writeUInt16LE(1 << 11, 6);
		local.writeUInt16LE(method, 8);
		local.writeUInt32LE(crc32(data), 14);
		local.writeUInt32LE(data.length, 18);
		local.writeUInt32LE(data.length, 22);
		local.writeUInt16LE(path.length, 26);
		const entry = Buffer.alloc(46);
		entry.writeUInt32LE(0x02014b50, 0);
		entry.writeUInt16LE((3 << 8) | 20, 4);
		local.copy(entry, 6, 4, 30);
		entry.writeUInt32LE(at, 42);
		locals.push(local, path, data);
		central.push(entry, path);
		at += 30 + path.length + data.length;
	}
	const directory = Buffer.concat(central);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(entries.length, 8);
	end.writeUInt16LE(entries.length, 10);
	end.writeUInt32LE(directory.length, 12);
	end.writeUInt32LE(at, 16);
	return new Uint8Array(Buffer.concat([...locals, directory, end]));
}

export const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

/** A recording's files with a frame for each of `said`, their pictures in `pictures`. */
export function recording(said: readonly string[], pictures: readonly Uint8Array[] = said.map(() => PNG)): Files {
	const file = (at: number) => `frames/frame-${String(at + 1).padStart(2, "0")}.png`;
	const annotation = {
		version: 1,
		durationMs: 59_000,
		transcript: { source: "hex", text: said.join(" ") },
		marks: said.map((_, at) => ({ id: `m${at}`, shape: "circle", on: "Save", frame: file(at) })),
		keyframes: said.map((text, at) => ({ index: at + 1, t: at * 7000, reason: "mark", file: file(at), said: text })),
		contactSheet: "contact-sheet.webp",
	};
	return {
		"annotation.json": JSON.stringify({ formatVersion: 1, annotation }),
		"contact-sheet.webp": pictures[0]!,
		...Object.fromEntries(pictures.map((picture, at) => [file(at), picture])),
		"summary.md": `[hex-annotate 0:59 · Display · .]\nOpen contact-sheet.webp and frames/ in that folder.\n${said.map((text, at) => `- #${at + 1} (0:0${at}) “${text}”`).join("\n")}\n`,
	};
}
