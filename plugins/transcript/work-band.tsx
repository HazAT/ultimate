// The sign in the message box that its own agent works, for the band of light at the box's foot (transcript.css). Pi Roam's box
// says so only by its Stop, which gives way to Send as soon as somebody types.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { type ConversationView, type LiveState, useHeld } from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";

const VIEW = ["view"] as const;

export function WorkSign({ where: { session, conversation } }: ComposerButtonProps) {
	return session === undefined || conversation === undefined ? null : (
		<InChat conversation={conversation} session={session} />
	);
}

function InChat(chat: { readonly session: SessionId; readonly conversation: ConversationKey }) {
	const hold = useHeld(AgentConversation, chat, VIEW);
	const view = hold.kind === "ready" ? (hold.held.data.view as ConversationView | null) : null;
	const live = view?.docs["pi.live"] as LiveState | undefined;
	return live?.run === undefined ? null : <span data-ultimate-at-work="" hidden />;
}
