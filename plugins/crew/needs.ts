// Which tool calls of the global @ultimate need its owner's yes. What bash does is out of sight here.
import { agentTool, Workspace } from "@earendil-works/pi-roam/v1";
import { ScheduleKind } from "../automations/contract.ts";
import type { Needs } from "./own.ts";

const place = (verb: string) => agentTool(Workspace.name, verb);

/** Tools that delete for good, hide, change who may do or see what, handle keys, publish, bring in new code or cost money. */
const ALWAYS = new Set([
	...["remove", "move", "hide", "make_group", "remove_group", "add_member", "remove_member"].map(place),
	...["invite", "invite_link", "revoke_invite"].map(place),
	...["set_role", "set_role_extra", "unset_role", "set_private"].map(place),
	"pi__control__plugins__remove",
	// A new source's code runs with all of this Pi's data; `update` and `retry` of one there stay free.
	"pi__control__plugins__install",
	"pi__control__plugins__new",
	"pi__model_tools__tools__generate_images",
	agentTool(ScheduleKind.name, "delete"),
	"pi__mcp__server__make",
	"pi__mcp__server__configure",
	"pi__mcp__files__make",
	"pi__mcp__files__configure",
	"pi__providers__model_provider__configure",
	"pi__public_address__address__configure",
]);
/** Those that do so with these arguments only. */
const WITH: Readonly<Record<string, (args: Readonly<Record<string, unknown>>) => boolean>> = {
	pi__control__plugins__switch: ({ on }) => on !== true,
	pi__sessions__session__configure: ({ shared }) => shared !== undefined,
	pi__ports__forwards__open: (args) => args.public === true,
};
const LOOKS = /^(?:list|read|get|search|find|fetch|describe)$/;
const WRITES =
	/^(?:add|append|apply|approve|archive|assign|call|cancel|change|clear|close|comment|create|delete|disable|edit|enable|exec|execute|grant|insert|invite|mark|merge|modify|move|open|pay|post|publish|put|remove|rename|replace|reply|reset|resolve|run|save|send|set|share|start|stop|submit|sync|transfer|trigger|update|upload|write)$/;

/** An MCP server is somebody else's service: all it does but plainly looking something up, on the web too, is sent out of this Pi. */
function isSentOut(name: string): boolean {
	const [kind, , ...tool] = name.split("__");
	if (kind !== "mcp") return false;
	// `updateIssue` and `update-issue` as `update_issue`.
	const words = tool
		.join("_")
		.replace(/([a-z])([A-Z])/g, "$1_$2")
		.toLowerCase()
		.split(/[_-]+/);
	// A web search or fetch (`tools_webSearch_run`) is a lookup too, paid or not.
	if (/(?:^|_)web_(?:search|fetch)(?:_|$)/.test(words.join("_"))) return false;
	const looks = [words[0], words.at(-1)].some((word) => LOOKS.test(word ?? ""));
	return !looks || words.some((word) => WRITES.test(word));
}

/** Every tool looked at here by name: `test/global.test.ts` looks each one up. */
export const GATED = [...ALWAYS, ...Object.keys(WITH)];

const SCHEDULES = ["create", "update", "resume"].map((verb) => agentTool(ScheduleKind.name, verb));

/** What call `args` of tool `name` needs in the global session. */
export function needsOf(name: string, args: Readonly<Record<string, unknown>>): Needs {
	if (ALWAYS.has(name) || isSentOut(name) || WITH[name]?.(args) === true) return "yes";
	return SCHEDULES.includes(name) ? "asked" : "";
}
