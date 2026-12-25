// What one stored message says of the context and the cost, read from the conversation's own entries: a turn is summed
// whole, however little of it the page has loaded.
import type { Context } from "@earendil-works/pi-roam/v1";
import type { AssistantMessage, Conversation, EntryId, EntryRecord } from "@earendil-works/pi-roam/v1/worker";
import { sizeAt } from "../shared/context-size.ts";
import type { Message, Spent } from "./contract.ts";
import { NOTHING, sum } from "./figures.ts";

type Entries = Pick<Conversation, "entries">;

export async function messageAt(conversation: Entries, id: EntryId, context: Context): Promise<Message | null> {
	const { items } = await conversation.entries({ minEntryId: id, maxEntryId: id }, 1, undefined, context);
	const [entry] = items;
	if (entry === undefined) return null;
	const answer = answerOf(entry);
	if (answer !== undefined) return ofAnswer(conversation, id, answer, context);
	return isInput(entry) ? ofInput(conversation, id, context) : null;
}

async function ofInput(conversation: Entries, id: EntryId, context: Context): Promise<Message | null> {
	let answered = false;
	for await (const entry of each(conversation, { minEntryId: id, order: "ascending" }, 8, context)) {
		if (entry.id === id) continue;
		// Nothing says what it was sent into: the context began anew first, or its own answer reported nothing.
		if (entry.head !== undefined || (answered && isInput(entry))) return null;
		const answer = answerOf(entry);
		if (answer === undefined) continue;
		answered = true;
		const { input, cacheRead, cacheWrite } = answer.usage;
		const size = input + cacheRead + cacheWrite;
		// One that failed or was cut off reported nothing; the run may have gone on with another.
		if (size > 0) return { model: keyOf(answer), size, answer: null, turn: null };
	}
	return null;
}

async function ofAnswer(
	conversation: Entries,
	id: EntryId,
	answer: AssistantMessage,
	context: Context,
): Promise<Message> {
	const models = new Map<string, Spent>();
	const tools = new Map<string, Spent>();
	let answers = 0;
	let cut = 0;
	let compacted = false;
	let turn: Message["turn"] = null;
	for await (const entry of each(conversation, { maxEntryId: id }, 50, context)) {
		const said = answerOf(entry);
		const [message] = entry.model ?? [];
		if (said !== undefined) {
			answers++;
			if (isCut(said)) cut++;
			add(models, keyOf(said), said.usage);
		} else if (message?.role === "toolResult" && message.usage !== undefined)
			add(tools, message.toolName, message.usage);
		else if (entry.kind === COMPACTION) compacted = true;
		else if (message !== undefined && isInput(entry)) {
			turn = {
				answers,
				took: answer.durationMs === undefined ? null : answer.timestamp + answer.durationMs - message.timestamp,
				cut,
				compacted,
				models: [...models].map(([key, spent]) => ({ key, spent })),
				tools: [...tools].map(([name, spent]) => ({ name, spent })),
			};
			break;
		}
	}
	return {
		model: keyOf(answer),
		size: sizeAt(answer) ?? null,
		answer: {
			thinking: answer.thinkingLevel ?? answer.providerThinkingLevel ?? "",
			spent: spentOf(answer.usage),
			took: answer.durationMs ?? null,
		},
		turn,
	};
}

const COMPACTION = "pi.compaction";

/** What the agent was told: by a person, another agent, a plugin or the note of a handoff. */
const isInput = ({ kind, model }: EntryRecord) => kind !== COMPACTION && model?.[0]?.role === "user";

function answerOf({ model }: EntryRecord): AssistantMessage | undefined {
	const message = model?.[0];
	return message?.role === "assistant" ? message : undefined;
}

/** Ended while it was written, before its provider reported what it used. */
const isCut = ({ stopReason, content, usage }: AssistantMessage) =>
	(stopReason === "aborted" || stopReason === "error") &&
	content.length > 0 &&
	usage.input + usage.output + usage.cacheRead + usage.cacheWrite === 0;

const keyOf = ({ provider, model }: AssistantMessage) => `${provider}/${model}`;

function add(to: Map<string, Spent>, key: string, usage: AssistantMessage["usage"]) {
	to.set(key, sum([to.get(key) ?? NOTHING, spentOf(usage)]));
}

export const spentOf = ({
	input,
	output,
	cacheRead,
	cacheWrite,
	cost,
}: Omit<AssistantMessage["usage"], "totalTokens">): Spent => ({
	input,
	output,
	cacheRead,
	cacheWrite,
	cost: cost.total,
});

/** The conversation's entries as `query` asks, `limit` read at a time. */
async function* each(conversation: Entries, query: Parameters<Entries["entries"]>[0], limit: number, context: Context) {
	let next: Awaited<ReturnType<Entries["entries"]>>["next"];
	do {
		const page = await conversation.entries(query, limit, next, context);
		yield* page.items;
		next = page.next;
	} while (next !== undefined);
}
