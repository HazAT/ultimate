// The tool with which an agent asks people to do something themselves. It doesn't end the run: the end wakes the agent.
import {
	agentTool,
	arr,
	bool,
	described,
	invalid,
	isChordError,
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
import type { PickCommand } from "./contract.worker.ts";
import { ASK_TO_DO, LOOK_AT_TO_DO, MESSAGE_MAX, Sees, TodoId } from "./todo.ts";
import { picked, plainCommand, showsSecret, toDoText } from "./todo-command.ts";
import { CHATS, COMMAND_MAX, Todos } from "./todo-own.ts";

type Where = (
	conversation: ToolExecutionApi["conversationId"],
	context: Parameters<typeof chord>[1],
) => Promise<Location>;

export const todoTool = (session: SessionId, where: Where, picker: () => PickCommand | undefined) =>
	defineTool({
		name: ASK_TO_DO,
		direct: true,
		scope: "main",
		callers: ["model"],
		description:
			"Asks people to do something you can't: type a password, sign in, run a command as themselves, look at something in " +
			"the room, say something in another chat. It waits in their Inbox until it is done. With `command`, one press there " +
			"opens a terminal of their own and runs it, on a phone too; nothing runs before. With `message` and `chat`, one press " +
			"opens that chat with the text in its message box, and they send it as their own words: never give them words to copy. Your run goes on: do what doesn't depend on it, then end your " +
			"turn. How it ended wakes you, with the exit code and the end of what it showed. Never ask people whether they are done: " +
			`look with \`${LOOK_AT_TO_DO}\`. With \`note\`, it is only for them to read or do in their own time, as news or a result to look at: nothing waits for it, and its end wakes nobody. For a decision or an approval use \`ask\`. Never put a secret into ` +
			"any of this, and never ask people to write one into the chat: they type it at a hidden prompt that the `command` asks for " +
			"(`read -rs`, or the program's own, as for `sudo`), never into an editor or a file.",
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
			message: opt(
				described(
					str({ min: 1, max: MESSAGE_MAX }),
					"What they are to say in `chat`, in their voice. They read all of it first and may change it. Not beside a `command`.",
				),
			),
			chat: opt(
				described(
					str({ min: 1, max: 100 }),
					`With \`message\`: "${CHATS.project}" (this project's), "${CHATS.global}" (Ultimate, above all projects) or another session's id.`,
				),
			),
			to: opt(described(arr(PersonId, { min: 1 }), "The people it is for. Left out: everybody this session asks.")),
			note: opt(
				described(
					bool(),
					"true: a note, without `command` or `message`. Its card has one key, Noted, and its end wakes nobody.",
				),
			),
		}),
		// The server knows the call, and answers what it asked for.
		replay: "safe",
		execute: async ({ title, why, command, sees, folder, machine, message, chat, to, note }, api, context) => {
			if (title.trim() === "" || why.trim() === "") throw invalid("args", "ask: title or why is empty");
			if (command === undefined && (sees ?? folder ?? machine) !== undefined)
				throw invalid("args", "ask: sees, folder and machine go with a command");
			if (note === true && (command ?? message) !== undefined)
				throw invalid("args", "ask: a note has no command and no message: ask without `note`");
			if (command !== undefined && (message ?? chat) !== undefined)
				throw invalid(
					"args",
					"ask: a command or a message, not both. For a command to run, leave out `message` and `chat`; for words to say in a chat, leave out `command`",
				);
			if ((message === undefined) !== (chat === undefined))
				throw invalid("args", "ask: message and chat go together");
			const place = async () => {
				if (machine !== undefined && folder !== undefined) return { machine, folder };
				const here = await where(api.conversationId, context);
				if (machine !== undefined && machine !== here.machine)
					throw invalid("args", "ask: name the folder on that machine too");
				return { machine: here.machine, folder: folder ?? here.folder };
			};
			const given = {
				conversation: conversationKey(api.conversationId),
				call: String(api.taskId),
				title: title.trim(),
				why,
				...(message === undefined || chat === undefined ? {} : { message: { text: message.trim(), chat } }),
				...(to === undefined ? {} : { to }),
				...(note === true ? { note } : {}),
			};
			type Run = { command: string; sees: Sees; machine: ThingId; folder: string };
			const ask = (run: Run | undefined) =>
				chord(
					async (ctx) =>
						(await ctx.get(Todos, { session })).ask(run === undefined ? given : { ...given, run }, ctx),
					context,
				);
			// A command written into `why` instead gets its Run key all the same, where it can have one; the agent hears which.
			const found =
				command === undefined && message === undefined && note !== true
					? await commandIn(title, why, picker(), conversationKey(api.conversationId), context)
					: undefined;
			let run: Run | undefined;
			let asked: Awaited<ReturnType<typeof ask>>;
			if (command !== undefined) {
				run = { command, sees: sees ?? "output", ...(await place()) };
				asked = await ask(run);
			} else if (found === undefined) asked = await ask(undefined);
			else {
				const sees = showsSecret(found) ? "ending" : "output";
				try {
					run = { command: found, sees, ...(await place()) };
					asked = await ask(run);
				} catch (error) {
					// Where it can't have one (no folder, no terminals there, people in `to` who may not run commands), it goes as asked.
					if (!isChordError(error, "invalid")) throw error;
					run = undefined;
					asked = await ask(undefined);
				}
			}
			const withdraw = `${agentTool(Workspace.name, "withdraw")}({ request: "${asked.todo}" })`;
			const added =
				run === undefined || command !== undefined
					? ""
					: ` Your why asks to run a command, so its card runs this with one press: \`${found}\`; you get ${run.sees === "output" ? "its output" : "only how it ended"}.`;
			const at = run === undefined ? "" : `${added} It will run on ${asked.where}.`;
			if (note === true) {
				const text = `It waits in the Inbox of ${asked.to.join(", ")} as a note. Its end wakes nobody: don't wait for it. ${withdraw} takes it back.`;
				return { output: [{ type: "text", text }], details: { todo: asked.todo } };
			}
			const text = `It waits in the Inbox of ${asked.to.join(", ")}.${at} How it ends wakes you: go on with what doesn't depend on it. ${LOOK_AT_TO_DO}({ request: "${asked.todo}" }) shows how it stands${run?.sees === "output" ? ", with its terminal" : ""}. ${withdraw} takes it back.`;
			return { output: [{ type: "text", text }], details: { todo: asked.todo } };
		},
	});

/** The command `why` asks people to run: by plain words, else as a model picked it out of them, if one is offered. */
async function commandIn(
	title: string,
	why: string,
	pick: PickCommand | undefined,
	conversation: ReturnType<typeof conversationKey>,
	context: Parameters<PickCommand>[1],
): Promise<string | undefined> {
	const plain = plainCommand(why);
	if (plain.kind !== "unsure") return plain.kind === "one" ? plain.command : undefined;
	if (pick === undefined) return undefined;
	try {
		return picked(why, await pick({ text: toDoText(title, why), conversation }, context));
	} catch {
		// The to-do goes as the agent asked it; the functions' settings tell why the model failed.
		context.abortSignal?.throwIfAborted();
		return undefined;
	}
}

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
