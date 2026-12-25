// What a conversation's repository has changed, read once for all parts of the page that show it, by the calls of Pi Roam's Changes
// pane: whoever may not read there, or whose folder is gone, gets nothing.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { type ChangedFile, type ChangedFiles, type NewFolder, Vcs } from "@earendil-works/pi-roam/v1/vcs";
import { plugin, useAction, useHeld, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { useConversationLocation, useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { useCallback, useEffect } from "react";

const NOTHING = [] as const;
const CONVERSATIONS = ["conversations"] as const;
/** The pause between two reads while its agent works, in ms: each runs some git commands on its machine. */
const AGAIN = 30_000;

/** Everything since `base`; where there is none (empty), what is not committed. */
type Changed = ChangedFiles & { readonly base: string };
const Changes = plugin("ultimate.branches").pageSlot<Changed | undefined>("changes", { initial: undefined });

/** The reads under way: two parts that ask at once share one. */
const reading = new Map<string, Promise<unknown>>();

export function useChanges(session: SessionId, conversation: ConversationKey) {
	const key = `${session} ${conversation}`;
	const [changes, setChanges] = usePageSlot(Changes, key);
	const where = useConversationLocation(session, conversation);
	const { machine, folder } = (where.kind === "ready" && where.chosen) || {};
	const hold = useHeld(Vcs, { session }, NOTHING);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const review = held?.plain;
	const { overlap } = useAction(held);
	const agent = useSessionAgent(session, CONVERSATIONS);
	const rows = agent.kind === "ready" ? agent.held.data.conversations.rows : undefined;
	const busy = rows?.find((row) => row.conversation === conversation)?.run.kind === "busy";
	const read = useCallback(() => {
		if (review === undefined || machine === undefined || folder === undefined || reading.has(key)) return;
		const at = { machine, folder };
		const reads = overlap(async (ctx) => {
			const found = await review.stack({ at }, ctx);
			if (found.kind === "none") return undefined;
			const { base, revisions } = found.stack;
			const [newest] = revisions;
			if (newest === undefined || (base === null && newest.kind !== "working")) return undefined;
			const oldest = (base && revisions.at(-1)) ?? newest;
			const files = await review.files({ at, range: { from: oldest.revision, to: newest.revision } }, ctx);
			return { ...files, base: base?.name ?? "" };
		}).then((reply) => {
			// Asked again later, a machine out of reach for a moment takes nothing away; one that stays so does.
			setChanges(reply.kind === "done" ? reply.value : undefined);
		});
		reading.set(key, reads);
		void reads.finally(() => reading.delete(key));
	}, [review, machine, folder, key, overlap, setChanges]);
	useEffect(() => {
		read();
		if (!busy) return;
		const timer = setInterval(() => {
			if (!document.hidden) read();
		}, AGAIN);
		return () => clearInterval(timer);
	}, [read, busy]);
	return { changes, read };
}

export type Sum = { readonly files: number; readonly added: number; readonly removed: number };

export function sumOf(files: readonly ChangedFile[], folders: readonly NewFolder[] = []): Sum {
	const sum = { files: files.length, added: 0, removed: 0 };
	for (const { additions, deletions } of files) {
		sum.added += additions;
		sum.removed += deletions;
	}
	for (const folder of folders) sum.files += folder.files;
	return sum;
}
