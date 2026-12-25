// What an agent in a thread may not call, because the outcome would land in the main conversation: Pi Roam's subagents,
// other sessions and automations all answer there, whichever conversation asked.
import type { SessionId } from "@earendil-works/pi-roam/v1";

/** Where a call comes from: a thread, or a subagent below one. */
type Caller = "thread" | "subagent";

const SUBAGENTS = "pi__subagents__tools__";
const AUTOMATIONS = "ultimate__automations__schedule__";

const NOT_TO_MAIN =
	"You belong to a thread, and nothing goes from there to the main conversation. Say it in your answer instead.";
const WAIT_HERE =
	"You are in a thread, and a subagent's report would go to the main conversation. Take its answer in the call: `once: true` or `wait: true`.";
const NOT_YOURS = "You belong to a thread, and only the subagents started in it are yours: this one reports elsewhere.";
const REPLY_ELSEWHERE = "You are in a thread, and the other session's reply would go to the main conversation.";
const FIRES_ELSEWHERE = "You are in a thread, and an automation sends its message to the main conversation.";

/** Why `caller` may not call `tool` with `args`, if it may not; `owns` tells whether a subagent was started in its thread. */
export function refusal(
	caller: Caller,
	tool: string,
	args: unknown,
	session: SessionId,
	owns: (subagent: string) => Promise<boolean>,
): string | undefined | Promise<string | undefined> {
	const { wait, once, to, name, session: target } = (args ?? {}) as Readonly<Record<string, unknown>>;
	const yours = async (subagent: unknown) => ((await owns(String(subagent))) ? undefined : NOT_YOURS);
	if (tool === `${SUBAGENTS}send`) {
		if (to === "main") return NOT_TO_MAIN;
		return caller === "thread" && wait !== true ? WAIT_HERE : yours(to);
	}
	// What else a subagent calls is answered to it, and it has no tools of the main agent.
	if (caller === "subagent") return undefined;
	switch (tool) {
		case `${SUBAGENTS}spawn`:
			return wait === true || once === true ? undefined : WAIT_HERE;
		case `${SUBAGENTS}stop`:
		case `${SUBAGENTS}update`:
			return yours(name);
		case "pi__agent_to_agent__messages__send":
			return REPLY_ELSEWHERE;
		case `${AUTOMATIONS}create`:
			return target === undefined || target === session ? FIRES_ELSEWHERE : undefined;
		case `${AUTOMATIONS}update`:
		case `${AUTOMATIONS}resume`:
		case `${AUTOMATIONS}run`:
			return FIRES_ELSEWHERE;
		default:
			return undefined;
	}
}
