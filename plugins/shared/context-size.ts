// How full a conversation's context is, on its session's worker: the one rule behind the context bar and the figures on
// each message (`ultimate.context`) and what fires on it (`ultimate.automations`), so that all say the same number.
import type { AssistantMessage, ConversationView } from "@earendil-works/pi-roam/v1/worker";

/** Those answers are no part of the context (Durable's `EXCLUDED_STOP_REASONS`). */
const EXCLUDED: readonly string[] = ["aborted", "error", "deferred"];

/**
 * The tokens the newest answer reported. `null`: begun anew (a compaction, a reset) and not measured since; `undefined`:
 * no answer to go by.
 */
export function tokensOf({ entries }: Pick<ConversationView, "entries">): number | null | undefined {
	for (const { model, head } of entries.toReversed()) {
		if (head !== undefined) return null;
		const answer = model?.findLast(
			(message): message is AssistantMessage => message.role === "assistant" && sizeAt(message) !== undefined,
		);
		if (answer !== undefined) return sizeAt(answer);
	}
	return undefined;
}

/**
 * The context's tokens as `answer` reported them, itself included; `undefined`: it is no part of the context, or reported
 * none. As pi-ai's `calculateContextTokens`, which Pi Roam doesn't hand out: what Pi Roam's own compaction goes by.
 */
export function sizeAt({ usage, stopReason }: AssistantMessage): number | undefined {
	if (EXCLUDED.includes(stopReason)) return undefined;
	return usage.totalTokens || usage.input + usage.output + usage.cacheRead + usage.cacheWrite || undefined;
}
