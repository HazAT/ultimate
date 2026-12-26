// Leaving words in a conversation without starting a run, on its session's worker: one at rest keeps them for its next
// request, one at work reads them at its next step, or keeps them once its run ends. What only the page shows is there at once.
import { type Context, type JsonValue, type NativeWatchable, until } from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationId } from "@earendil-works/pi-roam/v1/harness";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";

type Content = Extract<NonNullable<EntryRecord["model"]>[number], { readonly role: "user" }>["content"];

/**
 * Leaves `content` in `conversation` as an entry of `kind`, or without it one that only the page shows; the same `requestId`
 * again leaves nothing more. Whether there is such a conversation.
 */
export async function leave(
	harness: NativeWatchable<OpenHarness | undefined>,
	left: {
		readonly conversation: ConversationKey;
		readonly requestId: string;
		readonly kind: string;
		readonly data: JsonValue;
		readonly content?: Content;
	},
	context: Context,
): Promise<boolean> {
	const { conversation, requestId, kind, data, content } = left;
	const open = (await until(harness, (now) => now !== undefined, context))!;
	await open.ready(context);
	const found = await open.durable.conversation(conversationId(conversation), context);
	if (found === undefined) return false;
	const model = content && [{ role: "user" as const, content, timestamp: Date.now() }];
	await found.submit({ type: "write", requestId, entry: { kind, data, ...(model && { model }) } }, context);
	return true;
}
