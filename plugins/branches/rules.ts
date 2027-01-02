// The rules of the harness (`../shared/rule.ts`) on what a session does with the branches it started, and on how a
// coordinator ends its turn and where it puts scratch files.
import { agentTool, type Context, type SessionId } from "@earendil-works/pi-roam/v1";
import { MessagesKind } from "@earendil-works/pi-roam/v1/agent-to-agent";
import { type ConversationKey, conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import type { AnyRule, ToolRule } from "../shared/rule.ts";
import { Told } from "./own.ts";
import { tmpWriter } from "./tmp-writes.ts";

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

/** The rules of every session. */
export const SESSION_RULES: readonly AnyRule[] = [steerOwnBranch];

/** Whether the calling branch's session rests once the run of `conversation` ends (`RepositoryKind`'s `rests`). */
export type Rests = (conversation: ConversationKey, context: Context) => Promise<boolean>;

/**
 * The rules of a coordinator whose repository answers `rests`: the worker gives them only to coordinators. `scratch`:
 * whether the commands of a conversation get a `TMPDIR` of their own (`./worker.ts`), as a branch's on this machine do;
 * its helpers' too, which share that folder.
 */
export const coordinatorRules = (
	rests: Rests,
	scratch: (conversation: ConversationKey) => boolean,
): readonly AnyRule[] => [
	{
		name: "scratch-in-tmpdir",
		tool: "bash",
		replaces: [],
		check: ({ arguments: { command } }, api) => {
			if (typeof command !== "string" || !scratch(conversationKey(api.conversationId))) return undefined;
			const writer = tmpWriter(command);
			return writer === undefined ? undefined : `writes under /tmp (${writer})`;
		},
		act: {
			refuse:
				"This command writes under /tmp: a small quota that every session on this machine shares, and once it is full their commands fail. In a branch, scratch goes in `$TMPDIR`, a folder of your own that is removed with the branch (`mktemp -d` uses it by itself). If it must be /tmp, make the same call again and it runs.",
		},
	},
	{
		name: "no-idle-end",
		replaces: ["Never just end your turn"],
		check: async (_answer, api, context) =>
			(await rests(conversationKey(api.conversationId), context))
				? "it ended its turn with nothing to wake it"
				: undefined,
		act: {
			continue:
				"once this turn ends, nothing wakes you (no helper, test, question, branch or lander), and people see you as stuck. Submit, conclude, or `ask` a person. If you can't go on before another branch lands, `wait` for it (its id from `list`); if `list` doesn't show it, say which branch, and whoever started you records the wait. Then end your turn. If something does wake you that this can't see, say what in a line and end your turn.",
		},
	},
];

/** For `plugins/rules.mjs`, which reads their names and words alone. */
export const RULES: readonly AnyRule[] = [
	...SESSION_RULES,
	...coordinatorRules(
		() => Promise.reject(new Error("only a branch's worker asks whether it rests")),
		() => false,
	),
];
