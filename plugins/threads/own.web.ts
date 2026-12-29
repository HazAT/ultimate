// The names of the page's parts, and how a part finds the chat it stands in.
import { type SessionId, str } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { plugin, slotOf, useHost, useNarrowViewport } from "@earendil-works/pi-roam/v1/web";
import { useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { createContext, useCallback } from "react";
import { NOTE_MAX, type Thread } from "./contract.ts";

const web = plugin("ultimate.threads");

/** The threads beside a session's chat: one of them, or their list. */
export const ThreadsPane = web.sidePart<ConversationKey | undefined>("pane");

/** An area's main conversation, left there by `ThreadsCommands`, which is mounted once per area. */
export const AreaMain = web.pageSlot<ConversationKey | undefined>("area-main", { initial: undefined });

/** What an area's sheet shows on a phone: a thread, or the list (`null`). */
export const PhoneSheet = web.pageSlot<{ readonly thread: ConversationKey | null } | undefined>("phone-sheet", {
	initial: undefined,
});

/** A note to the main chat not sent yet, by its thread and the answer it goes with. */
export const BringNote = web.pageSlot("bring-note", {
	initial: "",
	stored: { version: 1, schema: str({ max: NOTE_MAX }), evict: "last" },
});

/** The thread around a part of Pi Roam's transcript or composer; none in any other conversation. */
export const InThread = createContext<
	| {
			readonly session: SessionId;
			readonly thread: Thread;
			/** Asks what to send of an answer to the main chat; none for a reader who may not. */
			readonly bring: ((answer: { readonly time: number; readonly text: string }) => void) | undefined;
	  }
	| undefined
>(undefined);

/** Opens a thread, or the list, in the area around the caller: a tab, on a phone a sheet. */
export function useOpenThreads(): ((thread: ConversationKey | undefined) => void) | undefined {
	const host = useHost();
	const side = useSessionSide();
	const narrow = useNarrowViewport();
	const open = useCallback(
		(thread: ConversationKey | undefined) => {
			if (side === undefined) return;
			if (narrow) slotOf(host, PhoneSheet, side.area).set({ thread: thread ?? null });
			else side.open(ThreadsPane, thread);
		},
		[host, side, narrow],
	);
	return side === undefined ? undefined : open;
}
