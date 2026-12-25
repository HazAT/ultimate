// A bar of ours above the message box, for the plugins that have one.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { createPortal } from "@earendil-works/pi-roam/v1/web";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ComponentType, type ReactNode, useLayoutEffect, useRef, useState } from "react";

type InSession = { readonly session: SessionId };

/** `Bar` as a composer part that shows in a session's main chat alone, not in a thread's or a subagent's. */
export function inMainChat(Bar: ComponentType<InSession>) {
	function Main({ session, conversation }: InSession & { readonly conversation: ConversationKey }) {
		const main = useMainConversation(session);
		return main.kind === "ready" && main.main === conversation ? <Bar session={session} /> : null;
	}
	return ({ where: { session, conversation } }: ComposerButtonProps) =>
		session === undefined || conversation === undefined ? null : (
			<Main conversation={conversation} session={session} />
		);
}

/**
 * Pi Roam has a place for parts beside and below the message box, none above it: from the one below, `children` go into
 * an element of ours before the box. Where the box isn't found they stay below.
 */
export function AboveComposer({ children }: { readonly children: ReactNode }) {
	const at = useRef<HTMLSpanElement>(null);
	const [place, setPlace] = useState<HTMLElement | "here">();
	useLayoutEffect(() => {
		const box = at.current?.closest("[data-composer-below]")?.previousElementSibling;
		if (!box?.matches("[data-composer]")) return setPlace("here");
		const above = document.createElement("div");
		box.before(above);
		setPlace(above);
		return () => above.remove();
	}, []);
	if (place === undefined) return <span hidden ref={at} />;
	return place === "here" ? children : createPortal(children, place);
}
