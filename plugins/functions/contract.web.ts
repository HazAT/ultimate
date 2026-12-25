// For other plugins' pages: the plain line of a command or script.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import { Lines } from "./contract.ts";

const READ = ["lines"] as const;

/** The line of tool call `call`; `undefined` while it has none, or with this plugin off. */
export function useLine(session: SessionId, conversation: ConversationKey, call: string): string | undefined {
	const hold = useHeld(Lines, { session, conversation }, READ);
	const lines = hold.kind === "ready" ? hold.held.data.lines : undefined;
	return lines !== undefined && Object.hasOwn(lines, call) ? lines[call] : undefined;
}
