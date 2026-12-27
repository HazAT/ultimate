// What became of an input sent to a session, read on that session's own process from the record Pi Roam keeps of it: which
// final answer settled it, or why none did. For messages sent to another agent, by a person (`ultimate.crew`) or by an agent.
import { type Context, type EpochMs, epochNow, epochOf, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationId, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { firstSentence } from "./first-words.ts";

/** How long a look waits for news, and between two glances at a message that isn't read yet, in ms. */
const LOOK_MS = 25_000;
const GLANCE_MS = 1_000;
/** How many entries before an answer are looked through for the others it answers. */
const LOOKED = 300;

/**
 * `none`: it isn't there; `open`: queued or read, no answer yet; `ended`: `answered` with `said`, `asks` people there
 * something (`said` its first sentence), `failed` (`said` why), `stopped`, or `unclear`: no answer can be told for certain.
 * `cut`: `said` is only its start; `shared`: the same answer is one to other people's messages there.
 */
export type Looked =
	| { readonly kind: "none" }
	| { readonly kind: "open"; readonly step: "queued" | "placed" }
	| {
			readonly kind: "ended";
			readonly end: "answered" | "asks" | "failed" | "stopped" | "unclear";
			readonly said: string;
			readonly cut?: true;
			readonly shared?: true;
			readonly at: EpochMs;
	  };

/** `ask`: the tool by which an agent asks people; `max`: as much of an answer as is told. */
export type Reading = { readonly ask: string; readonly max: number };

/** Answers once the input `request` of `conversation` stands otherwise than `known`, or after a while. */
export async function answerOf(
	{ durable }: OpenHarness,
	conversation: ConversationKey,
	request: string,
	known: "queued" | "placed" | null,
	{ ask, max }: Reading,
	context: Context,
): Promise<Looked> {
	const found = await durable.conversation(conversationId(conversation), context);
	const record = await found?.commit((tx) => tx.submissionByRequest(found.id, request), context);
	const message = record && (await durable.submission(record.id, context));
	if (found === undefined || message === undefined) return { kind: "none" };
	for (const late = Date.now() + LOOK_MS; ; ) {
		const now = await message.status(context);
		if (now.type !== "input") return { kind: "none" };
		if (now.status === "queued" || now.status === "placed") {
			if (now.status !== known || Date.now() > late) return { kind: "open", step: now.status };
			// It ends early once the message is settled.
			await message.wait(withAbortSignal(AbortSignal.timeout(GLANCE_MS), context)).catch(() => {
				context.abortSignal?.throwIfAborted();
			});
			continue;
		}
		const ended = { kind: "ended", said: "", at: epochNow() } as const;
		if (now.status === "unanswered") {
			if (now.reason === "aborted") return { ...ended, end: "stopped" };
			return { ...ended, end: "failed", said: typeof now.detail === "string" ? now.detail.slice(0, 500) : "" };
		}
		const { items } = await found.entries(
			{ maxEntryId: now.answer, order: "descending" },
			LOOKED,
			undefined,
			context,
		);
		const [answer] = items;
		const said = answer?.model?.[0];
		if (answer?.id !== now.answer || said?.role !== "assistant") return { ...ended, end: "unclear" };
		const at = epochOf(said.timestamp);
		const asks = said.content.find((part) => part.type === "toolCall" && part.name === ask);
		if (asks?.type === "toolCall")
			return { ...ended, end: "asks", said: firstSentence(String(asks.arguments.text ?? "")), at };
		// Its last words stood beside another call that ended the run: no answer.
		if (said.content.some(({ type }) => type === "toolCall")) return { ...ended, end: "unclear" };
		const text = said.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("");
		if (text.trim() === "") return { ...ended, end: "unclear" };
		return {
			...ended,
			end: "answered",
			said: text.slice(0, max).toWellFormed(),
			...(text.length > max && { cut: true }),
			...(isShared(items, now.entry) && { shared: true }),
			at,
		};
	}
}

/** Whether the run that ended with the first of `newestFirst` answered somebody else than the message at `mine` as well. */
function isShared(newestFirst: readonly EntryRecord[], mine: EntryRecord["id"]): boolean {
	for (const entry of newestFirst.slice(1)) {
		if (entry.id === mine) continue;
		const author = inputAuthor(entry);
		if (author?.kind === "person" || author?.kind === "agent") return true;
		const message = entry.model?.[0];
		// The answer before that run.
		if (message?.role === "assistant" && !message.content.some(({ type }) => type === "toolCall")) return false;
	}
	return false;
}
