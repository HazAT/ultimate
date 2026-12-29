// What became of the people's reply in a chat whose agent asked them something before it answered a question to it: read on
// that chat's own process, from its transcript and its run, the way `../shared/answer-of.ts` reads an input's record.
import { type Context, epochNow, epochOf, sleep } from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationId, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { type EntryRecord, LiveDoc, type Tx } from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import type { Looked } from "../shared/answer-of.ts";
import { firstSentence } from "../shared/first-words.ts";
import { Asked } from "./contract.ts";

/** How long a look waits for news, and between two glances, in ms. */
const LOOK_MS = 25_000;
const GLANCE_MS = 2_000;
/** Entries read at a time. */
const PAGE = 200;

type EntryId = EntryRecord["id"];
type Live = Awaited<ReturnType<Tx["doc"]>>;

/**
 * What became of the first message a person sent to `conversation` after the answer `after`, which asked them something:
 * their answer on its card, or what they wrote in the chat instead. It ends with the first final answer after it, which
 * answers it: `answered`, or `asks` again with a card (`entry`: that answer). A failed or stopped attempt ends it only where no
 * retry follows before the next input or the run's end; `unclear`: its run ended without any of these, or the answer
 * follows an input of somebody else than people, as Pi Roam matches an answer to the newest input before it. `open`: nobody wrote yet, or that run goes on. `none`: another question to this chat came first, which is followed on
 * its own. Answers once that stands, or after a while.
 */
export async function replyOf(
	{ durable }: OpenHarness,
	conversation: ConversationKey,
	after: EntryId,
	{ ask, max }: { readonly ask: string; readonly max: number },
	context: Context,
): Promise<Looked & { readonly entry?: number }> {
	const found = await durable.conversation(conversationId(conversation), context);
	if (found === undefined) return { kind: "none" };
	for (const late = Date.now() + LOOK_MS; ; ) {
		const now = await found.commit(async (tx) => {
			const entries: EntryRecord[] = [];
			const query = { conversationId: found.id, minEntryId: after, order: "ascending" } as const;
			let cursor: Parameters<Tx["scanEntries"]>[2];
			do {
				const page = await tx.scanEntries(query, PAGE, cursor);
				entries.push(...(page.items as EntryRecord[]));
				cursor = page.next;
			} while (cursor !== undefined);
			return endOf(
				entries.filter(({ id }) => id !== after),
				await tx.doc(LiveDoc, found.id),
				ask,
				max,
			);
		}, context);
		if (now.kind !== "open" || Date.now() > late) return now;
		await sleep(GLANCE_MS, context);
	}
}

function endOf(
	entries: readonly EntryRecord[],
	live: Live,
	ask: string,
	max: number,
): Looked & { readonly entry?: number } {
	const open = { kind: "open", step: "placed" } as const;
	const reply = entries.findIndex((entry) => entry.kind === Asked.kind || inputAuthor(entry)?.kind === "person");
	if (reply < 0) return open;
	if (entries[reply]!.kind === Asked.kind) return { kind: "none" };
	const ended = { kind: "ended", said: "", at: epochNow() } as const;
	const after = entries.slice(reply + 1);
	/** An attempt that failed: the run's end, unless a retry answers on before the next input. */
	let failed: Looked | undefined;
	/** Pi Roam takes an answer for the newest input before it: one by an agent, a plugin or an automation isn't the people's. */
	let theirs = true;
	for (const [index, entry] of after.entries()) {
		const said = entry.model?.[0];
		const author = inputAuthor(entry);
		if (author !== undefined) {
			if (failed !== undefined) return failed;
			theirs = author.kind === "person";
			continue;
		}
		if (said?.role !== "assistant") continue;
		const at = epochOf(said.timestamp);
		if (said.stopReason === "aborted" || said.stopReason === "error") {
			const why = (said.errorMessage ?? "").slice(0, 500);
			failed =
				said.stopReason === "aborted"
					? { ...ended, end: "stopped", at }
					: { ...ended, end: "failed", said: why, at };
			continue;
		}
		failed = undefined;
		// Only a card that was raised ends the run; a call that failed lets it go on.
		const later = after.slice(index + 1);
		const asks = said.content.find(
			(part) => part.type === "toolCall" && part.name === ask && resultOf(later, part.id)?.isError === false,
		);
		if (asks?.type === "toolCall") {
			if (!theirs) return { ...ended, end: "unclear", at };
			return { ...ended, end: "asks", said: firstSentence(String(asks.arguments.text ?? "")), at, entry: entry.id };
		}
		// A round of tools: the run goes on.
		if (said.content.some(({ type }) => type === "toolCall")) continue;
		const text = said.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("");
		if (text.trim() === "" || !theirs) return { ...ended, end: "unclear", at };
		return {
			...ended,
			end: "answered",
			said: text.slice(0, max).toWellFormed(),
			...(text.length > max && { cut: true }),
			at,
		};
	}
	const { run, runFailure } = live as { run?: unknown; runFailure?: { reason: string; detail?: string } };
	if (run !== undefined) return open;
	if (failed !== undefined) return failed;
	// Its run ended without an answer.
	if (runFailure?.reason === "aborted") return { ...ended, end: "stopped" };
	if (runFailure !== undefined) return { ...ended, end: "failed", said: (runFailure.detail ?? "").slice(0, 500) };
	return { ...ended, end: "unclear" };
}

/** The result of tool call `call` among `entries`. */
function resultOf(entries: readonly EntryRecord[], call: string) {
	for (const entry of entries)
		for (const message of entry.model ?? [])
			if (message.role === "toolResult" && message.toolCallId === call) return message;
	return undefined;
}
