// When @ultimate, or Ultimate above the projects, looks back and compacts by itself: with its context above the line people set and nobody writing, shortly
// before its prompt cache expires. The next message would else write the whole context into the cache anew.
import { type EpochMs, epochOf } from "@earendil-works/pi-roam/v1";
import type { ConversationView } from "@earendil-works/pi-roam/v1/worker";
import { sizeAt } from "../shared/context-size.ts";
import type { Fullness } from "./contract.ts";

const MINUTE = 60_000;
/** So long after the newest request, whose cache lasts an hour. The first request of its run starts that hour anew. */
const AFTER = 50 * MINUTE;
/** From then on it is too late: that request may find the cache gone. */
const TOO_LATE = 58 * MINUTE;

/** What people read of the automation in English, and agents of it. */
export const NUDGE_NAME = "Compaction nudge";
export const NUDGE_TEXT =
	"Offers people to compact the context once it is this full. If nobody writes, Ultimate looks back over its work and compacts by itself shortly before its prompt cache expires, where that cache lasts an hour.";

/** What @ultimate reads then. Its prompt names the pass (`../agent/prompt.ts`). */
export const BY_SELF_TEXT = `Nobody typed this: it comes by itself, once. Your context is above the line people set for it, nobody has written for a while, and your prompt cache expires in a few minutes, after which the next message would pay for all of this conversation anew.

Run a self-improvement pass, then compact.

Start no pass, and only compact, if nothing happened since the last one that it could learn from, or if one is still at work; in a project also if this session is Private or the project has no repository. Don't ask people anything now, and don't mark an answer as meant for them. What you asked them stays open: name it in your \`handoff\`, as you do an open goal.`;

/** When it does so by `fullness`; `null`: never, as nobody knows of a cache that lasts an hour. */
export const bySelfAt = ({ askedAt }: Fullness): EpochMs | null => (askedAt === null ? null : epochOf(askedAt + AFTER));
export const tooLateAt = (askedAt: EpochMs): EpochMs => epochOf(askedAt + TOO_LATE);

/**
 * When the newest answer in the context was asked for, if `model` gave it and its provider said that it keeps for an hour
 * what that request, or the last one that wrote anything, wrote into its cache. Else `null`: the cache is gone after
 * minutes, belongs to another model, or nobody says how long it lasts. An answer names its provider otherwise than the
 * settings do, so the same model at another provider goes unnoticed.
 */
export function askedAtIn({ entries }: Pick<ConversationView, "entries">, model: string | undefined): EpochMs | null {
	let newest: EpochMs | undefined;
	for (const entry of entries.toReversed()) {
		if (entry.head !== undefined) return null;
		for (const message of entry.model?.toReversed() ?? []) {
			if (message.role !== "assistant" || sizeAt(message) === undefined) continue;
			if (message.model !== model) return null;
			newest ??= epochOf(message.timestamp);
			if (message.usage.cacheWrite > 0) return (message.usage.cacheWrite1h ?? 0) > 0 ? newest : null;
		}
	}
	return null;
}
