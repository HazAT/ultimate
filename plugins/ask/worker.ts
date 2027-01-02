// The agent's side: the tool `ask`, which ends the run, the tool for what people do themselves (`todo-tool.ts`), and the refusal of Pi Roam's own question while it is given. And the
// server's ways to put words into a conversation: with what they mention (`answer.ts`), and without starting a run.
import {
	agentTool,
	allow,
	arr,
	constant,
	contribute,
	defineFacet,
	deny,
	described,
	invalid,
	obj,
	opt,
	PersonId,
	str,
	Workspace,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import {
	conversationKey,
	INPUT_ENTRY,
	inputAuthor,
	inputMentions,
	saidParts,
} from "@earendil-works/pi-roam/v1/harness";
import {
	type AfterToolsDecision,
	chord,
	defineTask,
	type EntryRecord,
	GenerationTask,
	hook,
	hookTask,
	type ToolExecutionApi,
	ToolTask,
	type Tx,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	againWhen,
	defineTool,
	SessionHarness,
	SessionSettings,
	switchesTools,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { RuleHelpers } from "../agent/contract.rules.ts";
import { leave } from "../shared/leave.ts";
import { rulesExtension } from "../shared/rule.ts";
import { answer } from "./answer.ts";
import { ASK, AskToolsKind, ClosedEntry, type Picture } from "./contract.ts";
import { CommandPickers } from "./contract.worker.ts";
import { Asks, Notes } from "./own.ts";
import { askPlugin } from "./plugin.ts";
import { Question } from "./questions.ts";
import { RULES } from "./rules.ts";
import { Todos } from "./todo-own.ts";
import { lookTool, todoTool } from "./todo-tool.ts";
import { todosText } from "./todo-words.ts";
import { openText } from "./words.ts";

/** How many entries back a message is looked for that no request had yet. */
const LOOKED = 20;
/** How long a request waits for the server to say what becomes of the open questions, in ms; then it goes without. */
const WROTE_MS = 5_000;

/** Pi Roam's own question. */
const PLAIN_ASK = agentTool(Workspace.name, "ask");

/** Ends the run its round's hook asked it for. */
const Asked = defineTask<null, { phase: "done" }, AfterToolsDecision>({
	name: askPlugin.id("asked"),
	version: 1,
	initial: () => ({ phase: "done" }),
	phases: {
		done: (_task, runtime, context) =>
			runtime.commit(
				() => ({ status: "terminal", outcome: { status: "completed", result: { terminate: true } } }),
				context,
			),
	},
	abort: (_task, runtime, context) =>
		runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
});

export default defineFacet((host) => {
	host.serve(CommandPickers, { compose: (table) => [...table][0]?.value });
	host.serve(
		Notes,
		(_params, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			const settings = self.registry(SessionSettings);
			return {
				answer: async (given, context) => {
					await answer(given, { harness, settings }, context);
					return null;
				},
				leave: async ({ conversation, id, text, data }, context) => {
					const requestId = `${askPlugin.name}:${id}`;
					await leave(harness, { conversation, requestId, kind: ClosedEntry.kind, data, content: text }, context);
					return null;
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "server" ? allow({}) : deny("ask: the server alone leaves notes")),
		},
	);
	// Registries are read from an object's `self`.
	contribute(host, askPlugin.id("agent"), (part) => {
		const { session } = part.registry(WorkerRuntime).value;
		const settings = part.registry(SessionSettings);
		const harness = part.registry(SessionHarness);
		const isSubagent = (conversation: Parameters<typeof conversationKey>[0]) => {
			const now = settings.value;
			return now?.known === true && now.conversations.get(conversationKey(conversation))?.name !== undefined;
		};

		const ask = defineTool({
			name: ASK,
			direct: true,
			scope: "main",
			// A script can't end the run.
			callers: ["model"],
			description:
				"Asks people a decision or an approval with an answer card. `text` explains, `questions` decide. It is your final " +
				"answer: the run ends after this step, and the answer arrives as your next message, with the name of whoever " +
				"gave it. Unless you are @ultimate or Ultimate above all projects, a new ask replaces your open one, so put in " +
				"everything that still needs a decision. The card holds all they need to decide, links and findings too: people may answer from the Inbox " +
				"without the chat, and a message written before the call may be lost. Put drafts in a question's text or an option's " +
				'preview, and name who acts ("I post it", "<name> posts it"), never "you".',
			parameters: obj({
				text: described(str({ min: 1, max: 20_000 }), "What it is about, in Markdown."),
				questions: described(
					arr(Question, { min: 1, max: 20 }),
					"The decisions: choice (one option), multi (any), confirm (yes/no), text (typed), scale (min to max with " +
						'end labels). The card adds "Something else…" and a note field itself.',
				),
				images: opt(
					described(
						arr(str({ min: 1 }), { min: 1, max: 20 }),
						"Pictures to show in the card: paths as you gave them to `read` in this conversation. Read each one first.",
					),
				),
				to: opt(
					described(arr(PersonId, { min: 1 }), "The people it is for. Left out: everybody this session asks."),
				),
			}),
			// The server knows the call, and answers the question it asked.
			replay: "safe",
			execute: async ({ images = [], text, ...args }, api, context) => {
				if (text.trim() === "") throw invalid("args", "ask: text is empty");
				const pictures = await picturesOf(images, api, context);
				const conversation = conversationKey(api.conversationId);
				const call = String(api.taskId);
				const folder =
					images.length === 0 ? undefined : (await harness.value?.location(conversation, context))?.folder;
				const paths = images.map((path) =>
					folder === undefined || path.startsWith("/") ? path : `${folder}/${path}`,
				);
				const { ask, to, replaced, standIn, standsFor, untold } = await chord(
					async (ctx) =>
						(await ctx.get(Asks, { session })).ask({ ...args, text, conversation, call, pictures, paths }, ctx),
					context,
				);
				const instead = replaced.length === 0 ? "" : ` It replaces your open question (${replaced.join("; ")}).`;
				const back = `${agentTool(Workspace.name, "withdraw")}({ request: "${ask}" }) takes it back.`;
				const away =
					standIn === ""
						? ""
						: untold === ""
							? ` ${standsFor} is hands-off, so ${standIn} answers in their place; they may still answer themselves.`
							: ` ${standsFor} is hands-off, but ${standIn} couldn't be told (${untold}): the card waits for ${standsFor}.`;
				return {
					output: [
						{
							type: "text",
							text: `Asked ${to.join(", ")}.${away}${instead} Your run ends with this step. ${back}`,
						},
					],
					details: { ask },
				};
			},
		});

		const pickers = part.registry(CommandPickers);
		const askToDo = todoTool(
			session,
			async (conversation, context) => {
				const place = await harness.value?.location(conversationKey(conversation), context);
				if (place === undefined)
					throw invalid("args", "ask: you work in no folder, so name `machine` and `folder`");
				return place;
			},
			() => pickers.value,
		);

		const lookAtToDo = lookTool(session);
		/** Made once: they remember what they refused. */
		const rules = rulesExtension(askPlugin.name, RULES, part.registry(RuleHelpers)).hooks ?? [];

		thingHarness(part, AskToolsKind, (things) => {
			const nearest = things.at(-1);
			const use = nearest && withTicks(nearest.ref, "use");
			if (use === undefined) return {};
			const again = againWhen([use.disabled], (off) => off.join());
			const off = use.disabled.value;
			const own = off.includes("manage") ? ({ kindTools: "withheld" } as const) : {};
			if (off.includes(ASK)) return { again, tasks: [Asked], ...own };
			return {
				again,
				...own,
				tools: [ask, askToDo, lookAtToDo],
				tasks: [Asked],
				hooks: [
					...rules,
					hook(ToolTask, {
						beforeTool: async ({ name }, api) => {
							if (name !== PLAIN_ASK) return undefined;
							return {
								block: isSubagent(api.conversationId)
									? "A subagent asks nobody: put the question in your final answer, and the main agent asks people."
									: `Ask with the tool \`${ASK}\` instead, called directly and not from a script: it takes several questions, your pick, and pictures.`,
							};
						},
					}),
					hook(GenerationTask, {
						// The first request that reads a message somebody wrote while a question was open. What was closed also
						// stays in the chat (`Notes`); a reminder is for this request alone.
						beforeRequest: async ({ messages }, api, context) => {
							if (isSubagent(api.conversationId)) return undefined;
							const said: { person: PersonId; text: string; mentions: boolean }[] = [];
							let wrote = false;
							for (const entry of (await api.entries({}, LOOKED, undefined, context)).items) {
								if (entry.model?.[0]?.role === "assistant") break;
								const author = entry.kind === INPUT_ENTRY ? inputAuthor(entry) : undefined;
								if (author?.kind === "person")
									said.push({
										person: author.person,
										text: wordsOf(entry),
										mentions: inputMentions(entry).length > 0,
									});
								if (author?.kind === "agent") wrote = true;
							}
							if (!wrote && said.length === 0) return undefined;
							const conversation = conversationKey(api.conversationId);
							const { closed, open, answers } = await chord(
								async (ctx) => (await ctx.get(Asks, { session })).wrote({ conversation, said }, ctx),
								withAbortSignal(AbortSignal.timeout(WROTE_MS), context),
							);
							if (said.length > 0)
								await chord(
									async (ctx) =>
										(await ctx.get(Todos, { session })).said(
											{ said: said.map(({ person, text }) => ({ person, text })) },
											ctx,
										),
									withAbortSignal(AbortSignal.timeout(WROTE_MS), context),
								);
							if (!wrote && answers === said.length) return undefined;
							const todos = await chord(
								async (ctx) => (await ctx.get(Todos, { session })).open({ conversation }, ctx),
								withAbortSignal(AbortSignal.timeout(WROTE_MS), context),
							);
							const withdraw = agentTool(Workspace.name, "withdraw");
							const told = [
								...closed,
								...(open.length === 0 ? [] : [openText(open, withdraw)]),
								...(todos.length === 0 ? [] : [todosText(todos, withdraw)]),
							];
							if (told.length === 0) return undefined;
							return {
								messages: [...messages, { role: "user", content: told.join("\n\n"), timestamp: api.now() }],
							};
						},
						afterTools: async (_assistant, results, api, context) => {
							for (const id of results) {
								const result = (await api.entry(id, context))?.model?.[0];
								if (result?.role === "toolResult" && result.toolName === ASK && !result.isError)
									return { tasks: [hookTask(Asked, null)] };
							}
							return undefined;
						},
					}),
				],
			};
		});
		switchesTools(part, AskToolsKind, {
			description: "Questions: whether the agents here ask people with Ultimate's answer card.",
			names: [ASK],
			seed: "Questions",
			scope: "main",
		});
	});
});

type Context = Parameters<typeof chord>[1];

/** What the sender of the input `entry` said, without what Pi Roam put around it. */
function wordsOf(entry: EntryRecord): string {
	const content = entry.model?.[0]?.content;
	if (content === undefined || typeof content === "string") return content ?? "";
	return saidParts<{ readonly type: string; readonly text?: string }>(content, entry)[0]?.text ?? "";
}

/**
 * The pictures at `paths`, as this conversation's `read` showed them: whoever may read the chat has them already, they
 * stay when the files go, and nothing is read that `read` would refuse.
 */
async function picturesOf(paths: readonly string[], api: ToolExecutionApi, context: Context): Promise<Picture[]> {
	if (paths.length === 0) return [];
	const wanted = new Set(paths);
	const found = new Map<string, Picture>();
	/** The pictures of the results seen so far, by the call each answers: a result comes after its call. */
	const results = new Map<string, Omit<Picture, "name">>();
	let cursor: Parameters<Tx["scanEntries"]>[2];
	do {
		const from = cursor;
		const page = await api.commit((tx) => tx.scanEntries({ conversationId: api.conversationId }, 200, from), context);
		for (const entry of page.items as EntryRecord[])
			for (const [message, said] of (entry.model ?? []).entries()) {
				if (said.role === "toolResult" && said.toolName === "read" && !said.isError) {
					const at = said.content.findIndex(({ type }) => type === "image");
					const image = said.content[at];
					if (image?.type === "image")
						results.set(said.toolCallId, {
							ref: { kind: "entry", entry: entry.id, message, part: at },
							type: image.mimeType,
						});
				}
				if (said.role !== "assistant") continue;
				for (const part of said.content) {
					if (part.type !== "toolCall" || part.name !== "read") continue;
					const path = (part.arguments as { path?: unknown }).path;
					const shown = results.get(part.id);
					if (typeof path === "string" && shown !== undefined && wanted.has(path) && !found.has(path))
						found.set(path, { ...shown, name: path.split("/").at(-1)! });
				}
			}
		cursor = page.next;
	} while (cursor !== undefined && found.size < wanted.size);
	const missing = [...wanted].filter((path) => !found.has(path));
	if (missing.length > 0)
		throw invalid(
			"args",
			`ask: \`read\` showed no picture at ${missing.join(", ")} in this conversation. \`images\` takes pictures alone: leave out a file that is no picture (Markdown, code) and put what matters of it into \`text\`; a picture you haven't read yet, \`read\` first, then ask again`,
		);
	return [...wanted].map((path) => found.get(path)!);
}
