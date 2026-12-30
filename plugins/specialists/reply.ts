// What became of the card a chat's agent showed people before it answered a question to it: read on that chat's own process from
// Pi Roam's record of the card's answer, as `../shared/answer-of.ts` reads any input's. Only the card counts: what people write in
// the chat instead ends it, as nobody can say which answer that settled.
import { type Context, sleep } from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationId, drawnInput, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import type { EntryRecord, Tx } from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { AnswerEntry, type AnswerData as CardAnswer } from "../ask/contract.ts";
import { answerOf, type Looked, type Reading } from "../shared/answer-of.ts";
import { Asked } from "./contract.ts";

/** How long a look waits for news, and between two glances, in ms. */
const LOOK_MS = 25_000;
const GLANCE_MS = 2_000;
/** Entries read at a time. */
const PAGE = 200;

type EntryId = EntryRecord["id"];
type Conversation = NonNullable<Awaited<ReturnType<OpenHarness["durable"]["conversation"]>>>;

/** What came of a question; of `asks`: the answer that asked (`entry`) and its card (`card`), whose answer is followed next. */
export type Followed =
	| Looked
	| (Extract<Looked, { kind: "ended" }> & { readonly entry: number; readonly card: string });
/** `talked`: somebody wrote in the chat before the card was answered. */
export type Replied = Followed | { readonly kind: "talked" };

/** `looked`, with where its card is when it asked people something; as it was where that can't be read. */
export async function withCard(
	{ durable }: OpenHarness,
	conversation: ConversationKey,
	request: string,
	looked: Looked,
	ask: string,
	context: Context,
): Promise<Followed> {
	if (looked.kind !== "ended" || looked.end !== "asks") return looked;
	const found = await durable.conversation(conversationId(conversation), context);
	const record = await found?.commit((tx) => tx.submissionByRequest(found.id, request), context);
	if (found === undefined || record?.type !== "input" || record.status !== "done") return looked;
	const card = await cardOf(found, record.answer, ask, context);
	return card === undefined ? looked : { ...looked, entry: record.answer as unknown as number, card };
}

/**
 * What became of the answer to card `card` (or one of several, between spaces), which the answer `after` showed: `open` while nobody answered it, `talked` once
 * somebody wrote in the chat first, `none` once another question to this chat came first; else what `answerOf` tells of that
 * answer as an input, with its own card where it asks again. Answers once that stands, or after a while.
 */
export async function replyOf(
	harness: OpenHarness,
	conversation: ConversationKey,
	{
		after,
		card,
		known,
	}: { readonly after: number; readonly card: string; readonly known: "queued" | "placed" | null },
	reading: Reading,
	context: Context,
): Promise<Replied> {
	const found = await harness.durable.conversation(conversationId(conversation), context);
	if (found === undefined) return { kind: "none" };
	const cards = card.split(" ");
	for (const late = Date.now() + LOOK_MS; ; ) {
		const first = await found.commit(async (tx) => {
			// With mentions the answer goes in by the plugin's own request; without, in the person's name.
			const mentioned = new Map<unknown, string>();
			for (const one of cards) {
				const request = `ultimate.ask:answer:${one}`;
				const record = await tx.submissionByRequest(found.id, request);
				if (record?.entry !== undefined) mentioned.set(record.entry, request);
			}
			for (const entry of await entriesAfter(tx, found.id, after as unknown as EntryId)) {
				if (entry.kind === Asked.kind) return "none" as const;
				const author = inputAuthor(entry);
				if (author?.kind !== "person") continue;
				const request = mentioned.get(entry.id);
				if (request !== undefined) return request;
				const given =
					entry.kind === AnswerEntry.kind ? (drawnInput(entry)?.data as CardAnswer | undefined) : undefined;
				if (given !== undefined && cards.includes(given.ask))
					return `inputs:person:${author.person}:answer:${given.ask}`;
				return "talked" as const;
			}
			return undefined;
		}, context);
		if (first === "none") return { kind: "none" };
		if (first === "talked") return { kind: "talked" };
		if (first !== undefined) {
			const looked = await answerOf(harness, conversation, first, known, reading, context);
			return withCard(harness, conversation, first, looked, reading.ask, context);
		}
		if (Date.now() > late) return { kind: "open", step: "queued" };
		await sleep(GLANCE_MS, context);
	}
}

/** The entries after `after`, oldest first. */
async function entriesAfter(tx: Tx, conversation: Conversation["id"], after: EntryId): Promise<EntryRecord[]> {
	const entries: EntryRecord[] = [];
	const query = { conversationId: conversation, minEntryId: after, order: "ascending" } as const;
	let cursor: Parameters<Tx["scanEntries"]>[2];
	do {
		const page = await tx.scanEntries(query, PAGE, cursor);
		entries.push(...(page.items as EntryRecord[]));
		cursor = page.next;
	} while (cursor !== undefined);
	return entries.filter(({ id }) => id !== after);
}

/** The cards that answer `answer` raised with tool `ask`, by the ids their calls' results name, between spaces; none where no call raised one. */
async function cardOf(
	found: Conversation,
	answer: EntryId,
	ask: string,
	context: Context,
): Promise<string | undefined> {
	const { said, entries } = await found.commit(
		async (tx) => ({ said: (await tx.entry(answer))?.model?.[0], entries: await entriesAfter(tx, found.id, answer) }),
		context,
	);
	if (said?.role !== "assistant") return undefined;
	const calls = new Set(
		said.content.flatMap((part) => (part.type === "toolCall" && part.name === ask ? [part.id] : [])),
	);
	// Of two cards at once one replaces the other, and which one can't be told here: either one's answer counts.
	const cards: string[] = [];
	for (const entry of entries)
		for (const message of entry.model ?? [])
			if (message.role === "toolResult" && calls.has(message.toolCallId) && !message.isError) {
				const { ask: card } = (message.details ?? {}) as { readonly ask?: unknown };
				if (typeof card === "string") cards.push(card);
			}
	return cards.length === 0 ? undefined : cards.join(" ");
}
