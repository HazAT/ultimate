// A message somebody is asked to say in another chat: where it goes, and its way into that chat's message box. It is never
// sent here: whoever sends it there says it in their own name, so it is theirs to read, to change and to send.
import { Composer } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { plugin, useLinks, useLocate, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { type ReactNode, useEffect } from "react";
import { inMainChat } from "../shared/above-composer.tsx";
import { unmarked } from "../shared/first-words.ts";
import { sentAs } from "./todo-words.ts";

/** Words on their way into the message box of `session`, which may not be on the page yet. */
type Words = { readonly session: SessionId; readonly text: string };
const Handed = plugin("ultimate.ask").pageSlot<Words | null>("message", { initial: null });

const NOTHING = [] as const;

/** A chat as its reader has it: its name, below its project's; `null`: they may not write there now; none while it loads. */
export type Chat = { readonly name: string } | null | undefined;

export function InChat(props: { readonly session: SessionId; readonly children: (chat: Chat) => ReactNode }) {
	return props.children(useChat(props.session));
}

function useChat(session: SessionId): Chat {
	const agent = useSessionAgent(session, NOTHING);
	const at = useLocate({ kind: "workspace", workspace: session });
	if (agent.kind === "loading" || at.kind === "loading") return undefined;
	if (agent.kind !== "ready" || agent.held.can.send === undefined || at.kind !== "ready") return null;
	// The path starts with Pi itself, which says nothing.
	const names = at.path.slice(1).map(({ name }) => unmarked(name));
	return { name: names.slice(-2).join(" / ") };
}

/** Opens a chat with words in its message box. */
export function useHandOver(): (words: Words) => void {
	const links = useLinks();
	const [, set] = usePageSlot(Handed);
	return (words) => {
		set(words);
		links.open({ kind: "workspace", workspace: words.session });
	};
}

/** In a session's message box: puts in what was handed to it, below what somebody typed there. */
export const TakeWords = inMainChat(function Take({ session }) {
	const box = Composer.useActions();
	const [words, set] = usePageSlot(Handed);
	const text = words?.session === session ? words.text : undefined;
	useEffect(() => {
		if (text === undefined) return;
		const typed = box
			.getValue()
			.map((part) => (typeof part === "string" ? part : "\0"))
			.join("");
		// Pressed again, it is there already.
		if (sentAs(typed, text) !== "whole") box.insert(typed.trim() === "" ? text : `\n\n${text}`, { at: "end" });
		// On a touch screen the keyboard would cover what they are to read.
		if (!matchMedia("(pointer: coarse)").matches) box.focus({ at: "end" });
		set(null);
	}, [box, set, text]);
	return null;
});
