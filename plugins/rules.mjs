// The rules the harness holds agents to (`shared/rule.ts`), run by `scripts/check.sh`: each plugin's in its `rules.ts`, as
// `RULES`. A rule's name is unique, and the words it `replaces` stand nowhere any more: not in a plugin's code or docs, nor in
// AGENTS.md. Spaces and line breaks count as one; words a prompt joins with `+` are found only within one of its parts.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const root = import.meta.dirname;
const { plugins } = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).chord;
const plain = (text) => text.replace(/\s+/g, " ");

const rules = [];
for (const name of plugins) {
	const file = join(root, name, "rules.ts");
	if (!existsSync(file)) continue;
	const { RULES } = await import(pathToFileURL(file).href);
	if (!Array.isArray(RULES)) throw new Error(`${name}/rules.ts: has to export RULES, a list of rules`);
	rules.push(...RULES.map((rule) => ({ ...rule, at: `${name}/rules.ts` })));
}

const wrong = [];
const names = new Set();
for (const { name, at } of rules) {
	if (names.has(name)) wrong.push(`${at}: another rule is called ${name} too`);
	names.add(name);
}

const texts = [["AGENTS.md", readFileSync(join(root, "../AGENTS.md"), "utf8")]];
for (const name of [...plugins, "shared"])
	for (const file of readdirSync(join(root, name), { recursive: true })) {
		if (!/\.(tsx?|md)$/.test(file) || file.startsWith("test/") || file === "rules.ts" || file === "rule.ts") continue;
		texts.push([`${name}/${file}`, readFileSync(join(root, name, file), "utf8")]);
	}
for (const { name, at, replaces } of rules)
	for (const words of replaces)
		for (const [file, text] of texts)
			if (plain(text).includes(plain(words)))
				wrong.push(
					`${file}: still says "${words}", which rule ${name} (${at}) holds agents to: take the words out`,
				);

if (wrong.length > 0) {
	console.error(wrong.join("\n"));
	process.exit(1);
}
