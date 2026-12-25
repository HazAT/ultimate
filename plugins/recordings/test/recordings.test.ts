// What a file that is only called a recording can't do, and what an agent gets of one.
import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { unpacked } from "../unpack.ts";
import { recordings } from "../worker.ts";
import { PNG, png, recording, zip } from "./zip.ts";

const refused = (bytes: Uint8Array<ArrayBuffer>) => {
	try {
		return unpacked(bytes) === undefined;
	} catch {
		return true;
	}
};

it("reads a recording as Hex packs it", () => {
	const got = unpacked(zip(recording(["This one\nhere.", "And that."])))!;
	assert.equal(got.length, 59_000);
	assert.equal(got.said, "This one here. And that.");
	assert.deepEqual(
		got.shots.map(({ said, at, drew }) => ({ said, at, drew })),
		[
			{ said: "This one here.", at: 0, drew: [{ shape: "circle", on: "Save" }] },
			{ said: "And that.", at: 7000, drew: [{ shape: "circle", on: "Save" }] },
		],
	);
	assert.deepEqual([...got.shots[0]!.picture.bytes], [...PNG]);
});

it("leaves whatever isn't one an ordinary file", () => {
	const good = recording(["Here."]);
	const whole = zip(good);
	const changed = (files: object) => zip({ ...good, ...files } as typeof good);
	const known = JSON.parse(good["annotation.json"] as string).annotation;
	const manifest = (annotation: object, formatVersion = 1) =>
		changed({ "annotation.json": JSON.stringify({ formatVersion, annotation: { ...known, ...annotation } }) });
	assert.ok(!refused(manifest({})), "unchanged it is one");
	const frame = { t: 0, file: "frames/frame-01.png" };
	for (const [what, bytes] of Object.entries({
		empty: new Uint8Array(),
		"no zip": new Uint8Array(1000),
		"cut off": whole.slice(0, -40),
		"its start gone": whole.slice(40),
		compressed: zip(good, 8),
		"thousands of files": zip([
			...Object.entries(good),
			...Array.from({ length: 5000 }, (_, at) => [`${at}`, ""] as const),
		]),
		"another zip": zip({ "hello.txt": "Hello" }),
		"no JSON": changed({ "annotation.json": "<script>alert(1)</script>" }),
		"a later format": manifest({}, 2),
		"no recording in it": zip({ ...good, "annotation.json": '{"formatVersion":1}', "original.txt": "mine" }),
		"nothing in it": manifest({ transcript: null, keyframes: [] }),
		"no pictures and no reason": manifest({ keyframes: [] }),
		"a huge manifest": manifest({ marks: "x".repeat(9_000_000) }),
		"a picture too large to draw": changed({ "frames/frame-01.png": png(19_000, 19_000) }),
		"an overview too large to draw": changed({ "contact-sheet.webp": png(19_000, 19_000) }),
		"no overview": manifest({ contactSheet: "gone.webp" }),
		"HTML for a picture": changed({ "frames/frame-01.png": "<html><script>alert(1)</script></html>" }),
		"a picture outside": manifest({ keyframes: [{ t: 0, file: "../../../etc/passwd" }] }),
		"a hundred pictures": manifest({ keyframes: Array(100).fill(frame) }),
		"one picture again and again": zip({
			...good,
			"frames/frame-01.png": new Uint8Array(Buffer.concat([PNG, Buffer.alloc(100_000)])),
			"annotation.json": JSON.stringify({
				formatVersion: 1,
				annotation: { ...known, keyframes: Array(40).fill(frame) },
			}),
		}),
	}))
		assert.ok(refused(bytes), what);
	// A size in the directory that reaches past the end of the file.
	const lies = zip(good);
	const end = lies.length - 22;
	const view = new DataView(lies.buffer);
	const entry = view.getUint32(end + 16, true);
	view.setUint32(entry + 20, 0xfffffff0, true);
	view.setUint32(entry + 24, 0xfffffff0, true);
	assert.ok(refused(lies), "a size past the end");
});

it("reads one without a picture of the screen", () => {
	const good = recording([]);
	const { annotation } = JSON.parse(good["annotation.json"] as string);
	const without = { ...annotation, transcript: { text: "Only words." }, noScreen: "not allowed" };
	const { "contact-sheet.webp": _, ...files } = good;
	const got = unpacked(
		zip({ ...files, "annotation.json": JSON.stringify({ formatVersion: 1, annotation: without }) }),
	);
	assert.equal(got?.said, "Only words.");
	assert.equal(got?.sheet, undefined);
});

it("reads one full of marks at once", () => {
	const good = recording(["Here."]);
	const { annotation } = JSON.parse(good["annotation.json"] as string);
	const mark = { frame: "frames/frame-01.png", shape: "circle", on: "x ".repeat(3_000_000) };
	const full = { ...annotation, keyframes: Array(40).fill(annotation.keyframes[0]), marks: [mark] };
	const bytes = zip({ ...good, "annotation.json": JSON.stringify({ formatVersion: 1, annotation: full }) });
	const from = performance.now();
	assert.equal(unpacked(bytes)!.shots.length, 40);
	assert.ok(performance.now() - from < 500);
});

it("gives the agent words and overview where it may work, and sends no other file as a picture", async () => {
	const files: Record<string, Uint8Array> = {
		"/up/words.md": new TextEncoder().encode("Said.\nMore."),
		"/up/sheet.png": PNG,
		"/etc/secret": new TextEncoder().encode("secret"),
	};
	const env = {
		openBinaryReader: async (path: string) =>
			files[path] === undefined
				? { ok: false, error: { code: "not_found" } }
				: {
						ok: true,
						value: {
							info: async () => ({ ok: true, value: { size: files[path]!.length } }),
							read: async (from: number, size: number) => ({
								ok: true,
								value: files[path]!.slice(from, from + size),
							}),
							close: async () => {},
						},
					},
	};
	const expand = (sheet: string, machine = "here", budget = { bytes: 1000, lines: 100, images: 1 }) => {
		const at = { tools: async () => ({ location: { machine: "here" }, env }), envAt: async () => undefined };
		const subject = { machine, words: "/up/words.md", sheet, length: 1, said: "", shots: [] };
		return recordings.expand(subject as never, at as never, budget, context as never);
	};
	const whole = await expand("/up/sheet.png");
	assert.ok(whole.kind === "expanded");
	assert.deepEqual(
		whole.content.map(({ type }) => type),
		["text", "image"],
	);
	assert.equal(whole.cut, undefined);

	const other = await expand("/etc/secret");
	assert.ok(other.kind === "expanded");
	assert.deepEqual(other.content, [{ type: "text", text: "Said.\nMore." }]);

	const short = await expand("/up/sheet.png", "here", { bytes: 7, lines: 1, images: 0 });
	assert.ok(short.kind === "expanded");
	assert.deepEqual(short.content, [{ type: "text", text: "Said." }]);
	assert.match(short.cut!, /words\.md.*sheet\.png/);

	for (const binary of [
		[97, 0, 98],
		[97, 0xe2, 0x82],
	]) {
		files["/up/words.md"] = new Uint8Array(binary);
		assert.equal((await expand("/up/sheet.png")).kind, "failed", "no binary file as text");
	}
	assert.equal((await expand("/up/sheet.png", "elsewhere")).kind, "unavailable");
});
