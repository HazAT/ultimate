// For other plugins' pages: a chat opened with words in its message box, which whoever reads them sends in their own name.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { plugin, useLinks, usePageSlot } from "@earendil-works/pi-roam/v1/web";

/** Words on their way into the message box of `session`, which may not be on the page yet. */
export type Words = { readonly session: SessionId; readonly text: string };
/** Taken by this plugin's `TakeWords`, in the chat itself. */
export const Handed = plugin("ultimate.ask").pageSlot<Words | null>("message", { initial: null });

/** Opens a chat with words in its message box. Without this plugin the chat opens, its box empty. */
export function useHandOver(): (words: Words) => void {
	const links = useLinks();
	const [, set] = usePageSlot(Handed);
	return (words) => {
		set(words);
		links.open({ kind: "workspace", workspace: words.session });
	};
}
