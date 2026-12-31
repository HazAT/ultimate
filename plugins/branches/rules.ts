// The rules of the harness (`../shared/rule.ts`) on what a session does with the branches it started.
import { agentTool, type SessionId } from "@earendil-works/pi-roam/v1";
import { MessagesKind } from "@earendil-works/pi-roam/v1/agent-to-agent";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import type { AnyRule, ToolRule } from "../shared/rule.ts";
import { Told } from "./own.ts";

/** A message to a branch at work otherwise waits until its run ends, while the branch goes on with the old task.
Sent where its run has ended, it starts the next one as before. A `steer: false` stands. */
const steerOwnBranch: ToolRule = {
	name: "steer-own-branch",
	tool: agentTool(MessagesKind.name, "send"),
	replaces: ["To one at work, whatever changes its task or limits, or tells it to stop, always goes with"],
	check: async ({ arguments: { session, steer } }, _api, context) => {
		if (steer !== undefined || typeof session !== "string") return undefined;
		const started = await chord(async (ctx) => {
			const { principal } = ctx;
			if (principal?.kind !== "worker") throw new Error("branches: a session's worker asks this");
			return (await ctx.get(Told, { session: principal.session })).started({ session: session as SessionId }, ctx);
		}, context);
		return started ? "a message to a branch this session started" : undefined;
	},
	act: { arguments: ({ arguments: args }) => ({ ...args, steer: true }) },
};

export const RULES: readonly AnyRule[] = [steerOwnBranch];
