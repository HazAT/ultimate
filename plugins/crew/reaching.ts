// Which tool calls of an agent go to other sessions, and what they do there: what the server is asked about before one of
// them runs (`reach.ts`).
import { agentTool, type SessionId } from "@earendil-works/pi-roam/v1";
import { MessagesKind } from "@earendil-works/pi-roam/v1/agent-to-agent";
import { type AutomationId, ScheduleKind } from "../automations/contract.ts";
import type { Right, Target } from "./own.ts";

const message = (verb: string) => agentTool(MessagesKind.name, verb);
const automation = (verb: string) => agentTool(ScheduleKind.name, verb);

/** Pi Roam's list of the sessions an agent may write to, whose names are not everybody's. */
export const LIST = message("list");

/** Pi Roam's tool that writes to another session. */
export const SEND = message("send");

const RIGHTS: Readonly<Record<string, Right>> = {
	[message("answer")]: "read",
	[SEND]: "send",
	[message("stop")]: "stop",
};
/** An automation writes to its session later, so making, changing or running one is writing there. */
const MAKES = [automation("create"), automation("update")];
const RUNS = [automation("update"), automation("resume"), automation("run")];

/** What call `args` of tool `name` does at other sessions; empty: nothing. */
export function targetsOf(name: string, args: Readonly<Record<string, unknown>>): Target[] {
	const targets: Target[] = [];
	const right = RIGHTS[name];
	if (right !== undefined) targets.push({ right, session: args.session as SessionId });
	if (MAKES.includes(name)) {
		if (typeof args.session === "string") targets.push({ right: "send", session: args.session as SessionId });
		if (typeof args.answers === "string") targets.push({ right: "read", session: args.answers as SessionId });
	}
	if (RUNS.includes(name)) targets.push({ right: "send", automation: args.automation as AutomationId });
	return targets;
}
