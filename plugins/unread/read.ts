// Marking as read, for a chat or for everything: the answers marked as meant for the reader, and Pi Roam's read mark.
import { type EpochMs, MyMarks, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ReadAt } from "@earendil-works/pi-roam/v1/sessions";
import { type Command, messageOf, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useCallback } from "react";
import { type Marked, UnreadNow } from "./contract.ts";
import { messages } from "./messages.ts";
import { unreadPlugin } from "./plugin.ts";

const MARKED = ["marked"] as const;
const NOTHING = [] as const;
/** The most the server takes at once. */
const AT_ONCE = 100;

/** The marked answers the reader hasn't seen, and the way to say that they have; `undefined` while it loads. */
export function useMarked() {
	const hold = useHeld(UnreadNow, {}, MARKED);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const { overlap } = useAction(held);
	const marked: readonly Marked[] | undefined = held?.data.marked;
	const see = useCallback(
		async (ids: readonly string[]) => {
			if (held) await overlap((ctx) => held.plain.seen({ ids: ids.slice(0, AT_ONCE) }, ctx));
		},
		[held, overlap],
	);
	return { marked, see };
}

/** Sets Pi Roam's read mark of a session to its newest answer's time. */
export function useReadTo(): (session: WorkspaceId, answeredAt: unknown) => void {
	const hold = useHeld(MyMarks, {}, NOTHING);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const { overlap } = useAction(held);
	return useCallback(
		(session, answeredAt) => {
			if (held === undefined || typeof answeredAt !== "number") return;
			void overlap(async (ctx) => {
				try {
					const mark = { workspace: session, row: session, mark: ReadAt.name, value: answeredAt as EpochMs };
					await held.plain.set(mark, ctx);
				} catch (error) {
					// Another device read further meanwhile.
					if (messageOf(error)?.key !== "markBelow") throw error;
				}
			});
		},
		[held, overlap],
	);
}

/** The page's event once everything was marked as read: then no line has to say where something new begins. */
export const ALL_READ = unreadPlugin.id("all-read");

/** Marks everything as read, after asking. */
export const MarkAllRead: Command = {
	id: unreadPlugin.id("mark-all-read"),
	title: messages.message("markAll"),
	keys: ["shift+escape"],
};
