// What one stored message says of the context and the cost, read from the conversation's own entries: a turn is summed
// whole, however little of it the page has loaded.
import type { Context } from "@earendil-works/pi-roam/v1";
import type { AssistantMessage, Conversation, EntryId, EntryRecord } from "@earendil-works/pi-roam/v1/worker";
import { sizeAt } from "../shared/context-size.ts";
import type { Change, Message, RunChanges, Spent } from "./contract.ts";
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

/** The answer that made tool call `toolCall`, at entry `after` or later. */
export async function callerAt(
	conversation: Entries,
	toolCall: string,
	after: EntryId,
	context: Context,
): Promise<EntryId | null> {
	for await (const entry of each(conversation, { minEntryId: after, order: "ascending" }, 8, context))
		if (answerOf(entry)?.content.some((part) => part.type === "toolCall" && part.id === toolCall)) return entry.id;
	return null;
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

/**
 * What each answer of the run after entry `after` did otherwise than the answer before it, also one before the run. Answers
 * that reported nothing, as one that failed, count for neither side.
 */
export async function runAt(conversation: Entries, after: EntryId, context: Context): Promise<RunChanges> {
	let before: Before | undefined;
	for await (const entry of each(conversation, { maxEntryId: after }, 20, context)) {
		const answer = answerOf(entry);
		if (answer !== undefined && promptOf(answer) > 0) {
			before = { answer, anew: before?.anew ?? false, prompt: before?.prompt ?? false };
			break;
		}
		before = beforeAt(entry, before);
	}
	const changes: Change[] = [];
	let step = 1;
	for await (const entry of each(conversation, { minEntryId: after, order: "ascending" }, 8, context)) {
		if (entry.id === after) continue;
		if (entry.head !== undefined || isInput(entry)) return { changes, ended: true };
		const answer = answerOf(entry);
		if (answer === undefined) {
			before = beforeAt(entry, before);
			continue;
		}
		if (promptOf(answer) > 0) {
			const change = before?.answer === undefined ? null : changeOf(before as Required<Before>, answer, step);
			if (change !== null) changes.push(change);
			before = { answer, anew: false, prompt: false };
		}
		step += stepsIn(answer);
	}
	return { changes, ended: false };
}

/** The answer before, and whether the context began anew (no cache can hold over that) or the prompt or tools changed since. */
type Before = { readonly answer?: AssistantMessage; readonly anew: boolean; readonly prompt: boolean };

const beforeAt = (entry: EntryRecord, before: Before | undefined): Before => ({
	...before,
	anew: (before?.anew ?? false) || entry.head !== undefined || entry.kind === COMPACTION,
	prompt: (before?.prompt ?? false) || entry.kind === SYSTEM,
});

const SYSTEM = "pi.system";

/** What tokens of the prompt this request sent. */
const promptOf = ({ usage }: AssistantMessage) => usage.input + usage.cacheRead + usage.cacheWrite;

/** The steps an answer adds to its run's line: its thoughts, its words before calls and its calls. */
const stepsIn = ({ content }: AssistantMessage) =>
	content.filter((part) =>
		part.type === "toolCall"
			? true
			: part.type === "thinking"
				? part.thinking.trim() !== ""
				: part.type === "text" && part.text.trim() !== "",
	).length;

/** A miss below both is the cache's granularity or too small to mention. */
const MISS_TOKENS = 20_000;
const MISS_COST = 0.1;

function changeOf(
	{ answer: before, anew, prompt }: Required<Before>,
	answer: AssistantMessage,
	step: number,
): Change | null {
	const thinking = [thinkingOf(before), thinkingOf(answer)] as const;
	const change: Change = {
		step,
		key: keyOf(answer),
		model: keyOf(before) === keyOf(answer) ? null : { from: keyOf(before), to: keyOf(answer) },
		// Older answers didn't record their level: nothing to compare then.
		thinking: thinking.includes("") || thinking[0] === thinking[1] ? null : { from: thinking[0], to: thinking[1] },
		miss: anew ? null : missOf(before, answer, prompt),
	};
	return change.model === null && change.thinking === null && change.miss === null ? null : change;
}

const thinkingOf = (answer: AssistantMessage) => answer.thinkingLevel ?? answer.providerThinkingLevel ?? "";

/**
 * As Pi's own terminal app counts it (`cache-stats.ts`): the tokens of the request before that this one paid for again, what
 * that cost beyond reading them from the cache. Not for a provider that reported no cache on either.
 */
function missOf(before: AssistantMessage, answer: AssistantMessage, prompt: boolean): Change["miss"] {
	const { input, cacheRead, cacheWrite, cost } = answer.usage;
	if (before.usage.cacheRead + before.usage.cacheWrite + cacheRead + cacheWrite === 0) return null;
	const tokens = Math.min(promptOf(before), promptOf(answer)) - cacheRead;
	const paid = input + cacheWrite > 0 ? (cost.input + cost.cacheWrite) / (input + cacheWrite) : 0;
	// Without a read to go by, a tenth of the price, as providers charge for one.
	const read = cacheRead > 0 ? cost.cacheRead / cacheRead : paid / 10;
	const lost = tokens * Math.max(0, paid - read);
	if (tokens <= 1024 || (tokens < MISS_TOKENS && lost < MISS_COST)) return null;
	return { tokens, cost: lost, idle: Math.max(0, answer.timestamp - before.timestamp), prompt };
}
