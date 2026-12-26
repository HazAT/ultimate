// What a specialist's chat has of all that its session offers: which tools, which lines of the list of what scripts can call,
// which skills. It only takes away: nothing here gives a tool its session doesn't have.
import type { Extension } from "@earendil-works/pi-roam/v1/worker";
import { CODEMODE_TOOL_NAME } from "@earendil-works/pi-roam/v1/worker";
import { ASK, ASK_TO_DO, LOOK_AT_TO_DO } from "../ask/contract.ts";
import type { Definition } from "./contract.ts";
import { ASK_ULTIMATE, COMMIT, RECALL, REMEMBER, SET_SUBJECT } from "./names.ts";

/** What each has besides what its file names: scripts, asking people, the project's memory, and what this plugin gives. */
const ALWAYS = [
	CODEMODE_TOOL_NAME,
	ASK,
	ASK_TO_DO,
	LOOK_AT_TO_DO,
	"memory",
	ASK_ULTIMATE,
	REMEMBER,
	RECALL,
	COMMIT,
	SET_SUBJECT,
];
/** Groups each has: what was said here before a summary. */
const GROUPS = ["pi__context__tools"];

/** Its tools and tool groups by name. */
export const namesOf = ({ files, tools }: Definition): readonly string[] => [...ALWAYS, ...GROUPS, ...files, ...tools];

/** Whether tool `name` is one of `names`, or in one of the groups among them. */
export const isGiven = (names: readonly string[], name: string) =>
	names.some((given) => name === given || name.startsWith(`${given}__`));

/** Of all tools `extensions` bring, those given. */
export const givenOf = (names: readonly string[], extensions: readonly Extension[]) => {
	const given = new Map<string, NonNullable<Extension["tools"]>[number]>();
	for (const { tools = [] } of extensions)
		for (const tool of tools) if (isGiven(names, tool.name)) given.set(tool.name, tool);
	return [...given.values()];
};

/** Pi Roam's list of what scripts can call (its section `codemode`), one line for each group, without those not given. */
export const onlyGroups = (text: string, names: readonly string[]) =>
	text
		.split("\n")
		.filter((line) => {
			const [, group] = /^- ([a-z]\w*__\w+): /.exec(line) ?? [];
			return group === undefined || isGiven(names, group);
		})
		.join("\n");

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
