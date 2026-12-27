// What a specialist's chat has of all that its session offers: which tools, which lines of the list of what scripts can call,
// which skills. It only takes away: nothing here gives a tool its session doesn't have.
import type { Extension } from "@earendil-works/pi-roam/v1/worker";
import { CODEMODE_TOOL_NAME, namespacesOf } from "@earendil-works/pi-roam/v1/worker";
import { ASK, ASK_TO_DO, LOOK_AT_TO_DO } from "../ask/contract.ts";
import type { Definition } from "./contract.ts";
import { ASK_SPECIALIST, ASK_ULTIMATE, COMMIT, RECALL, REMEMBER, SET_SUBJECT } from "./names.ts";

/** What each has besides what its file names: scripts, asking people, the project's memory, and what this plugin gives. */
const ALWAYS = [
	CODEMODE_TOOL_NAME,
	ASK,
	ASK_TO_DO,
	LOOK_AT_TO_DO,
	"memory",
	ASK_ULTIMATE,
	ASK_SPECIALIST,
	REMEMBER,
	RECALL,
	COMMIT,
	SET_SUBJECT,
];
/** Groups each has: what was said here before a summary. */
const GROUPS = ["pi__context__tools"];

/** Its tools, single ones and groups, by name. */
export const namesOf = ({ files, tools }: Definition): readonly string[] => [...ALWAYS, ...GROUPS, ...files, ...tools];

/** A single tool of an MCP server, `mcp__<server>__<tool>`: a server's part has no `__`, a tool's may. */
const MCP_TOOL = /^mcp__.+?__/;

/** Whether tool `name` is one of `names`, or in one of the groups among them; `mcp__a__get` never gives `mcp__a__get__all`. */
export const isGiven = (names: readonly string[], name: string) =>
	names.some((given) => name === given || (!MCP_TOOL.test(given) && name.startsWith(`${given}__`)));

/** Of all tools `extensions` bring, those given. */
export const givenOf = (names: readonly string[], extensions: readonly Extension[]) => {
	const given = new Map<string, NonNullable<Extension["tools"]>[number]>();
	for (const { tools = [] } of extensions)
		for (const tool of tools) if (isGiven(names, tool.name)) given.set(tool.name, tool);
	return [...given.values()];
};

/**
 * Pi Roam's list of what scripts can call (its section `codemode`), one line for each group, without those not given. Of a group with
 * single tools given it names these alone: its own words may speak of the others.
 */
export function onlyGroups(text: string, names: readonly string[], extensions: readonly Extension[]) {
	const namespaces = namespacesOf(extensions);
	return text
		.split("\n")
		.flatMap((line) => {
			// One that still connects says so in brackets, and has no tools yet.
			const [, head, group, waits] = /^(- ([a-z]\w*__\w+)( \([^)]*\))?)(?::|$)/.exec(line) ?? [];
			if (group === undefined || isGiven(names, group)) return [line];
			const single = names.filter((name) =>
				waits ? name.startsWith(`${group}__`) : namespaces.get(name)?.name === group,
			);
			if (single.length === 0) return [];
			return [`${head}: you have only ${single.join(", ")}. The rest of it is refused, whatever its own words say.`];
		})
		.join("\n");
}

/** Which of `names` are no tool and no group here; one of a server that still connects isn't missing yet. */
export function missingTools(names: readonly string[], extensions: readonly Extension[]) {
	const tools = extensions.flatMap(({ tools = [] }) => tools.map(({ name }) => name));
	const groups = extensions.flatMap(({ namespace, namespaces = [] }) => [
		...(namespace ? [namespace] : []),
		...namespaces,
	]);
	return names.filter(
		(name) =>
			!tools.some((tool) => isGiven([name], tool)) &&
			!groups.some((group) => isGiven([name], group.name) || (group.pending && name.startsWith(`${group.name}__`))),
	);
}

const SKILL = /^ *<skill>\n.*?^ *<\/skill>\n?/gms;

/** Pi Roam's list of skills with those of `names` alone, and which of them it doesn't have; as it is where it is written another way. */
export function onlySkills(text: string | undefined, names: readonly string[]) {
	const listed = text?.match(SKILL) ?? [];
	const isNamed = (skill: string) => names.includes(/<name>(.*?)<\/name>/.exec(skill)?.[1] ?? "");
	const own = listed.filter(isNamed);
	const missing = names.filter((name) => !own.some((skill) => skill.includes(`<name>${name}</name>`)));
	if (text !== undefined && listed.length === 0) return { text, missing: [] };
	return {
		text: own.length === 0 ? undefined : text?.replace(SKILL, (skill) => (isNamed(skill) ? skill : "")),
		missing,
	};
}
