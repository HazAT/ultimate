// The way to what the chat hasn't loaded: the entry of an answer, looked for by the answer's time, or of the message a question
// card came after; and Pi Roam's own address of an entry, which loads it, brings the chat there and marks it.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { type ConversationKey, INPUT_ENTRY } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation, ChatEntry } from "@earendil-works/pi-roam/v1/sessions";
import { type EntryRecord, useAction, useHeld, useLinks } from "@earendil-works/pi-roam/v1/web";
import { useCallback } from "react";

const NOTHING = [] as const;
/** The most entries one read answers. */
const PAGE = 100;

/** Where a question card stands: its tool's result says which request it shows (`ultimate.ask`). */
const RESULT = "pi.tool-result";
/** The messages a card can come after that the chat draws as rows of their own: what people wrote. */
const WRITTEN: ReadonlySet<string> = new Set(["pi.user", INPUT_ENTRY, ChatEntry.kind]);

/** What is looked for: the answer written at `at`, or the message before the card of request `request`. */
export type Sought = { readonly at: number } | { readonly request: string };

/** Looks for the entry of what `sought` names, back from the newest; `undefined` until the chat can be read. */
export function useFindEntry(session: SessionId, main: ConversationKey) {
	const hold = useHeld(AgentConversation, { session, conversation: main }, NOTHING);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const { overlap } = useAction(held);
	const read = held?.can.read;
	const find = useCallback(
		(sought: Sought) =>
			overlap(async (ctx) => {
				let isPast = false;
				for (let before = {}; ; ) {
					const page = await read!.entries({ ...before, limit: PAGE }, ctx);
					const entries = page.items as EntryRecord[];
					for (const { id, kind, model } of entries.toReversed()) {
						const message = model?.[0] as { timestamp?: number; details?: Record<string, unknown> } | undefined;
						if ("at" in sought) {
							if (kind === "pi.assistant" && message?.timestamp === sought.at) return id;
						} else if (isPast && WRITTEN.has(kind)) return id;
						else if (kind === RESULT && [message?.details?.ask, message?.details?.todo].includes(sought.request))
							isPast = true;
					}
					const oldest = entries[0];
					if (!page.more || oldest === undefined) return undefined;
					before = { maxEntry: oldest.id - 1 };
				}
			}),
		[overlap, read],
	);
	return read === undefined ? undefined : find;
}

/**
 * Opens entry `entry` of `conversation` in `session`'s chat, in place of what the address said; without one, the chat
 * alone again.
 */
export function useGoToEntry() {
	const links = useLinks();
	return useCallback(
		(session: SessionId, conversation: ConversationKey, entry?: number) =>
			links.replace(
				{ kind: "workspace", workspace: session },
				{ kind: "piece", piece: entry === undefined ? [] : ["~c", conversation, "~entry", String(entry)] },
			),
		[links],
	);
}
