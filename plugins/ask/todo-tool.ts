// The tool with which an agent asks people to do something themselves. It doesn't end the run: the end wakes the agent.
import {
	agentTool,
	arr,
	described,
	invalid,
	obj,
	opt,
	PersonId,
	type SessionId,
	str,
	type ThingId,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import { conversationKey, type Location } from "@earendil-works/pi-roam/v1/harness";
import { chord, type ToolExecutionApi } from "@earendil-works/pi-roam/v1/worker";
import { defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { ASK_TO_DO, LOOK_AT_TO_DO, Sees, TodoId } from "./todo.ts";
import { COMMAND_MAX, Todos } from "./todo-own.ts";

type Where = (
	conversation: ToolExecutionApi["conversationId"],
	context: Parameters<typeof chord>[1],
) => Promise<Location>;

export const todoTool = (session: SessionId, where: Where) =>
	defineTool({
		name: ASK_TO_DO,
		direct: true,
		scope: "main",
		callers: ["model"],
		description:
			"Asks people to do something you can't: type a password, sign in, run a command as themselves, look at something in " +
			"the room. It waits in their Inbox until it is done. With `command`, one press there opens a terminal of their own " +
			"and runs it, on a phone too; nothing runs before. Your run goes on: do what doesn't depend on it, then end your " +
			"turn. How it ended wakes you, with the exit code and the end of what it showed. Never ask people whether they are done: " +
			`look with \`${LOOK_AT_TO_DO}\`. For a decision or an approval use \`ask\`. Never put a secret into ` +
			"any of this, and never ask people to write one into the chat: they type it into the terminal.",
		parameters: obj({
			title: described(
				str({ min: 1, max: 120, pattern: "^[^\\n\\r]+$" }),
				'What to do, in a line, in their language: "Sign in to GitHub".',
			),
			why: described(
				str({ min: 1, max: 10_000 }),
				"Markdown: why it is needed, and what they will meet: which password it asks for, what to choose. Without `command`, the steps.",
			),
			command: opt(
				described(
					str({ min: 1, max: COMMAND_MAX }),
					"Runs with `bash -lc`. They read all of it first, so keep it short. For a machine that isn't in this session, an `ssh -t` command.",
				),
			),
			sees: opt(
				described(
					Sees,
					"With `command`. `output`, when left out: you can read its terminal while it runs, and get the end of it. What you " +
						"read stands in the chat for all its readers. What people type hidden, as for `sudo` or `ssh`, isn't shown " +
						"there. `ending`: you get how it ended alone, for a command that shows a secret itself: a token, a key, a sign-in link or code.",
				),
			),
			folder: opt(described(str({ min: 1, max: 4096 }), "Where it runs, a full path. Left out: where you work.")),
			machine: opt(described(str<ThingId>({ min: 1 }), "Another machine of this session, by its id.")),
			to: opt(described(arr(PersonId, { min: 1 }), "The people it is for. Left out: everybody this session asks.")),
		}),
		// The server knows the call, and answers what it asked for.
		replay: "safe",
		execute: async ({ title, why, command, sees, folder, machine, to }, api, context) => {
			if (title.trim() === "" || why.trim() === "") throw invalid("args", "ask: title or why is empty");
			if (command === undefined && (sees ?? folder ?? machine) !== undefined)
				throw invalid("args", "ask: sees, folder and machine go with a command");
			const place = async () => {
				if (machine !== undefined && folder !== undefined) return { machine, folder };
				const here = await where(api.conversationId, context);
				if (machine !== undefined && machine !== here.machine)
					throw invalid("args", "ask: name the folder on that machine too");
				return { machine: here.machine, folder: folder ?? here.folder };
			};
			const run = command === undefined ? undefined : { command, sees: sees ?? "output", ...(await place()) };
			const given = {
				conversation: conversationKey(api.conversationId),
				call: String(api.taskId),
				title: title.trim(),
				why,
				...(run === undefined ? {} : { run }),
				...(to === undefined ? {} : { to }),
			};
			const asked = await chord(async (ctx) => (await ctx.get(Todos, { session })).ask(given, ctx), context);
			const withdraw = `${agentTool(Workspace.name, "withdraw")}({ request: "${asked.todo}" })`;
			const at = run === undefined ? "" : ` It will run on ${asked.where}.`;
			const text = `It waits in the Inbox of ${asked.to.join(", ")}.${at} How it ends wakes you: go on with what doesn't depend on it. ${LOOK_AT_TO_DO}({ request: "${asked.todo}" }) shows how it stands${run?.sees === "output" ? ", with its terminal" : ""}. ${withdraw} takes it back.`;
			return { output: [{ type: "text", text }], details: { todo: asked.todo } };
		},
	});

/** Shows the agent how something it asked for stands, with the terminal while a command runs. */
export const lookTool = (session: SessionId) =>
	defineTool({
		name: LOOK_AT_TO_DO,
		direct: true,
		scope: "main",
		callers: ["model"],
		description:
			`Shows how something you asked for with \`${ASK_TO_DO}\` stands: whether it waits, runs (since when, for how long nothing ` +
			"new, and what its terminal shows now) or how it ended. Look before you ask a person anything about it. Its end " +
			"wakes you by itself, so don't call this again and again to wait.",
		parameters: obj({ request: described(TodoId, `The id that \`${ASK_TO_DO}\` answered.`) }),
		replay: "safe",
		execute: async ({ request }, _api, context) => {
			const { text } = await chord(
				async (ctx) => (await ctx.get(Todos, { session })).look({ todo: request }, ctx),
				context,
			);
			return { output: [{ type: "text", text }] };
		},
	});
