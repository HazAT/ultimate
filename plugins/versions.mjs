// Stored data whose version a store at an older one can't reach, run by `scripts/check.sh`. Chord refuses such a store when
// the plugin loads, while Pi Roam still lists the plugin as loaded: its object fails, and all that holds it waits and fails.
// - A document (`plugin.document(name, { version })`) above 1 needs `migrate`: Chord calls it from each older version.
// - A `json(schema, { version })` column above 1 needs `migrate`: its older cells migrate when read.
// - A table (`plugin.table(name, { version })`) starts at 1 and goes up only by `evolveTable`: a store below the history's
//   base is refused. A version edited in place (the same number, other columns) can't be seen here; Chord refuses it too.
// Read from the text, as TypeScript 7 has no parser to import: comments, strings and regular expressions are blanked first.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = import.meta.dirname;
const { plugins } = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).chord;

/** `text` with comments, strings, templates and regular expressions as spaces, its lines kept. */
function code(text) {
	const out = [...text];
	const blank = (from, to) => {
		for (let i = from; i < to; i++) if (out[i] !== "\n") out[i] = " ";
	};
	let last = "";
	for (let i = 0; i < text.length; ) {
		const c = text[i];
		const start = i;
		if (c === "/" && text[i + 1] === "/") i = text.indexOf("\n", i) < 0 ? text.length : text.indexOf("\n", i);
		else if (c === "/" && text[i + 1] === "*")
			i = text.indexOf("*/", i + 2) < 0 ? text.length : text.indexOf("*/", i + 2) + 2;
		else if (
			c === '"' ||
			c === "'" ||
			c === "`" ||
			(c === "/" && (last === "" || /[(,=:[!&|?{};+\-*%<>~^]/.test(last)))
		) {
			let inClass = false;
			for (i++; i < text.length; i++) {
				if (text[i] === "\\") i++;
				else if (c === "/" && text[i] === "[") inClass = true;
				else if (c === "/" && text[i] === "]") inClass = false;
				else if (text[i] === c && !inClass) break;
			}
			i++;
			blank(start + 1, i - 1);
			last = "x";
			continue;
		} else {
			if (!/\s/.test(c)) last = /[\w$]/.test(c) ? "x" : c;
			i++;
			continue;
		}
		blank(start, i);
	}
	return out.join("");
}

/** The top-level parts of the bracketed list opening at `open`, split at commas, with where each starts. */
function parts(text, open) {
	const found = [];
	let depth = 0;
	let from = open + 1;
	for (let i = open; i < text.length; i++) {
		if ("([{".includes(text[i])) depth++;
		else if (")]}".includes(text[i]) && --depth === 0) {
			found.push({ at: from, text: text.slice(from, i) });
			return found.filter((part) => part.text.trim() !== "");
		} else if (text[i] === "," && depth === 1) {
			found.push({ at: from, text: text.slice(from, i) });
			from = i + 1;
		}
	}
	return found;
}

const CALL = /(?:\.(document|table)|\b(defineDocument|defineTable)|(?<![.\w$])(json))\s*\(/g;
const wrong = [];
const seen = { document: 0, table: 0, json: 0 };
for (const plugin of plugins)
	for (const file of readdirSync(join(root, plugin), { recursive: true })) {
		if (!/\.tsx?$/.test(file) || file.startsWith("test/") || file.includes("node_modules")) continue;
		const path = join(plugin, file);
		const text = code(readFileSync(join(root, path), "utf8"));
		for (const call of text.matchAll(CALL)) {
			const kind = (call[1] ?? call[2] ?? call[3]).replace(/^define/, "").toLowerCase();
			const args = parts(text, call.index + call[0].length - 1);
			const options = args[1]?.text.trim();
			if (args.length !== 2 || !options.startsWith("{")) continue;
			seen[kind]++;
			const at = `${path}:${text.slice(0, call.index).split("\n").length}`;
			const keys = new Map(
				parts(options, 0).map((part) => {
					const [, key, value] = /^\s*([\w$]+)\s*(?::([\s\S]*))?/.exec(part.text) ?? [];
					return [key, value?.trim()];
				}),
			);
			const version = keys.get("version");
			if (version === undefined || !/^\d+$/.test(version))
				wrong.push(`${at}: ${kind} whose version isn't a number written out: write it as one`);
			else if (Number(version) > 1 && kind === "table")
				wrong.push(
					`${at}: table declared at version ${version}: a store at an older one is refused. Declare it at 1 and raise it with evolveTable`,
				);
			else if (Number(version) > 1 && !keys.has("migrate"))
				wrong.push(
					`${at}: ${kind} at version ${version} without migrate: a store at an older one is refused. Add migrate: (old, from) => …, from ${version === "2" ? "version 1" : `each version 1 to ${Number(version) - 1}`}`,
				);
		}
	}
if (seen.document === 0 || seen.table === 0 || seen.json === 0)
	wrong.push(
		`found ${JSON.stringify(seen)}: a kind of definition isn't recognised any more; mend plugins/versions.mjs`,
	);
if (wrong.length > 0) {
	console.error(`Stored data an older store can't reach (plugins/versions.mjs):\n${wrong.join("\n")}`);
	process.exit(1);
}
