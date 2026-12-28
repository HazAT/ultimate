// The system prompt a branch's session started with, for its handoff card (`handoff-card.tsx`). It holds the agent's
// instructions and files read where it works, so it goes by the rule of Pi Roam's own Session Info: Configure on the
// session's agent. Decided on the session's worker: nobody else gets any of it from here, its size included.
import { arr, int, method, nul, obj, Session, SessionId, type Static, str, union } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { Prompt } from "../shared/prompt.ts";
import { branchesPlugin } from "./plugin.ts";

const At = obj({ conversation: ConversationKey });

/** The tools a script can call in one plugin, or in one MCP server, whose `plugin` is empty. */
export const ScriptTools = obj({
	plugin: str(),
	name: str(),
	tools: arr(obj({ name: str(), hint: str(), text: str() })),
});
export type ScriptTools = Static<typeof ScriptTools>;

export const StartPrompt = branchesPlugin.remote("start-prompt", {
	version: 4, // the skills: how many, where from, which were read
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		/** The estimated tokens of its sections and of its tools, and how many skills it lists; `null` before the first request. */
		size: method(At, union([obj({ sections: int(), tools: int(), skills: int() }), nul()])),
		read: method(At, union([Prompt, nul()])),
		/** What its scripts can call now, beside the tools it was given at the start: nothing keeps which those were then. */
		scripts: method(At, arr(ScriptTools)),
	},
	// Named like the agent thing's, by which the worker admits people.
	ticks: { configure: { gives: ["size", "read", "scripts"] } },
});
