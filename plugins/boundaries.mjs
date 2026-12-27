// Who may use whom among the plugins, and which need Ultimate's core, run by `scripts/check.sh`. Another plugin is used through
// its contract files alone (`contract.ts`, `contract.server.ts`, `contract.web.ts`); `shared` knows no plugin; and a plugin uses
// only those above it here, so no two depend on each other. Tests may use what they like.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ORDER = [
	// They use no other plugin.
	["agent", "aloud", "claude-code", "context", "dictation", "reader", "recordings", "threads"],
	["ask"],
	["automations", "branches", "loader"],
	["specialists"],
	["crew"],
	["functions"],
	// Each stands on those above; nobody needs them.
	["bar", "goals", "setup", "transcript", "unread"],
	["sounds", "subagents"],
	["shell"],
];
// The one circle. The loader reads which repositories there are; branches tells it when a load would cut off a landing. The
// loader has to run while branches is broken, as it loads the repair, so neither can hold both.
const CIRCLE = ["branches", "loader"];

// These belong to Ultimate's core and say so under `requires` in their `plugin.json`: switching the core off offers to switch
// them off too. All others are independent, for a Pi Roam without Ultimate, so they require none of these. Nor does anybody
// else: `crew` and `branches` are switched off to repair a Pi, and that has to stay one step.
const CORE = "agent";
const NEED_CORE = [
	"bar",
	"branches",
	"crew",
	"functions",
	"goals",
	"loader",
	"setup",
	"shell",
	"specialists",
	"subagents",
	"transcript",
	"unread",
];

const root = import.meta.dirname;
const { plugins } = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).chord;
const levelOf = (name) => ORDER.findIndex((level) => level.includes(name));
const wrong = plugins.filter((name) => levelOf(name) < 0).map((name) => `${name}: has no place in ORDER`);
const marked = readFileSync(join(root, "shell/brand.css"), "utf8");
for (const name of plugins) {
	const { requires = [] } = JSON.parse(readFileSync(join(root, name, "plugin.json"), "utf8"));
	const needs = NEED_CORE.includes(name);
	if (requires.includes(`ultimate.${CORE}`) !== needs)
		wrong.push(`${name}/plugin.json: ${needs ? "has to require" : "may not require"} ultimate.${CORE}`);
	for (const other of NEED_CORE)
		if (requires.includes(`ultimate.${other}`))
			wrong.push(`${name}/plugin.json: nobody may require ultimate.${other}`);
	if (marked.includes(`"/-/plugin/ultimate.${name}?"`) !== (needs || name === CORE))
		wrong.push(`${name}: shell/brand.css draws the U beside the core and those that need it, no others`);
}
// The repository's own address installs the independent ones alone.
const alone = JSON.parse(readFileSync(join(root, "../package.json"), "utf8")).chord.plugins.map((path) =>
	path.replace("plugins/", ""),
);
const independent = plugins.filter((name) => name !== CORE && !NEED_CORE.includes(name));
if (alone.toSorted().join() !== independent.toSorted().join())
	wrong.push(`package.json at the top: has to list the independent plugins: ${independent.join(", ")}`);
for (const from of [...plugins, "shared"])
	for (const file of readdirSync(join(root, from), { recursive: true })) {
		if (!/\.tsx?$/.test(file) || file.startsWith("test/")) continue;
		const text = readFileSync(join(root, from, file), "utf8");
		for (const [, to, path] of text.matchAll(/(?:\bfrom|\bimport|\bimport\()\s*["']\.\.\/([\w-]+)\/([^"']+)["']/g)) {
			if (to === "shared") continue;
			const at = `${from}/${file}: ${to}/${path}`;
			if (from === "shared") wrong.push(`${at}: shared knows no plugin`);
			else if (!/^contract(\.\w+)?\.ts$/.test(path)) wrong.push(`${at}: not a contract of ${to}`);
			else if (levelOf(to) >= levelOf(from) && !(CIRCLE.includes(from) && CIRCLE.includes(to)))
				wrong.push(`${at}: ${from} may not use ${to}`);
		}
	}
// A CSS module would stand in the stylesheet of every plugin that imports it, once for each: `shared/sheet.ts` gives rules once.
for (const file of readdirSync(join(root, "shared"), { recursive: true }))
	if (file.endsWith(".module.css"))
		wrong.push(`shared/${file}: on the page once per plugin; give its rules with shared/sheet.ts`);
if (wrong.length > 0) {
	console.error(`${wrong.join("\n")}\nWho may use whom: plugins/boundaries.mjs`);
	process.exit(1);
}
