// The crew tools, behind code mode and for main conversations: a subagent's final answer is its report, so one that
// ended its turn to wait for a test would report too early.
import {
	agentTool,
	arr,
	type Context,
	described,
	forbidden,
	int,
	lit,
	map,
	obj,
	opt,
	type SessionId,
	str,
	unknown,
} from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationKey, type Location, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { CrewToolsKind } from "./contract.ts";
import { AgentsOf, ModelOf, RunId, Started, TestArgs, Tests } from "./own.ts";
import { SPAWN } from "./prompt.ts";
import { ROLES, type Role } from "./roles.ts";
import { TASK } from "./told.ts";

/** Where a conversation works now. */
type Where = (conversation: ConversationKey, context: Context) => Promise<Location | undefined>;

export function crewTools(session: SessionId, where: Where) {
	return [test(session, where), cancel(session), role(session)];
}

const tool = (verb: string) => agentTool(CrewToolsKind.name, verb);

function test(session: SessionId, where: Where) {
	return defineTool({
		name: tool("test"),
		description:
			"Runs a long command (a test suite, a build) in the background, in your folder, with bash. Answers `{ run, log }` " +
			"at once; then end your turn. A message wakes you with passed or failed, the exit code, the duration, the end of " +
			"the output and the log file. Never wait or poll for it. For anything under a minute use bash.",
		parameters: obj({
			command: described(TestArgs.command, "The command, as you would give it to bash"),
			timeout: opt(
				described(TestArgs.timeout, "Seconds until it is stopped and fails: 1800 when left out, at most 14400"),
			),
		}),
		structuredOutputSchema: Started,
		scope: "main",
		execute: async (args, api, context) => {
			const conversation = conversationKey(api.conversationId);
			const location = await where(conversation, context);
			if (location === undefined) throw forbidden("crew: this conversation works in no folder, so nothing can run");
			return answered(
				await chord(
					async (ctx) =>
						(await ctx.get(Tests, { session })).start(
							{ ...args, call: String(api.taskId), conversation, location },
							ctx,
						),
					context,
				),
			);
		},
	});
}

function cancel(session: SessionId) {
	return defineTool({
		name: tool("cancel"),
		description:
			"Stops a test run of this session (`run` from test's answer; left out: all of them) with everything it started. " +
			"No message comes for it. Answers `{ cancelled }`, how many were running.",
		parameters: obj({ run: opt(RunId) }),
		structuredOutputSchema: obj({ cancelled: int() }),
		scope: "main",
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await ctx.get(Tests, { session })).cancel(args, ctx), context)),
	});
}

function role(session: SessionId) {
	return defineTool({
		name: tool("role"),
		description:
			`Prepares a subagent in a role: answers the arguments for ${SPAWN}, to which you add its name:\n` +
			`return await tools.${SPAWN}({ name: "review-1", ...await tools.${tool("role")}({ role: "reviewer", task: "…" }) });\n` +
			"reviewer: reads a commit range (name it as base..head, and what the change should do) and answers " +
			"{ result: { findings: [{ file, line, severity, why }], blocked } }. tester: tries something on a running app and " +
			"answers { result: { verdict, evidence, steps } }. scout: answers one question about the code. worker and designer: " +
			"make one commit in your folder and report by message; two that touch the same files run one after the other. " +
			"This project's own roles, where it has some, work the same and report by message; with `once: true` added the call " +
			"waits for the answer. Add to `tools` what the task needs, such as a browser's namespace. The answer names the " +
			"`model` people set for that helper, where they set one: leave it. Only when a person asks for another one, write " +
			"`model` after `...await …role(…)`.",
		parameters: obj({
			role: described(str({ min: 1, max: 100 }), "One of those, or one of this project's own"),
			task: described(str({ min: 1, max: 100_000 }), "Everything it needs to know: it sees nothing else"),
		}),
		structuredOutputSchema: obj({
			task: str(),
			tools: arr(str()),
			model: opt(ModelChoice),
			once: opt(lit(true)),
			schema: opt(map(unknown())),
		}),
		scope: "main",
		replay: "safe",
		execute: async ({ role, task }, _api, context) => {
			const { text, tools, model } = await chord(async (ctx) => {
				const told = await (await ctx.get(AgentsOf, { session })).role({ role }, ctx);
				return { ...told, model: await (await ctx.get(ModelOf, { session })).model({ role }, ctx) };
			}, context);
			const { once, schema }: Partial<Role> = Object.hasOwn(ROLES, role) ? ROLES[role as keyof typeof ROLES] : {};
			return answered({
				task: `${text}${TASK}${task}`,
				tools,
				...(model === null ? {} : { model }),
				...(once === undefined ? {} : { once }),
				...(schema === undefined ? {} : { schema }),
			});
		},
	});
}
