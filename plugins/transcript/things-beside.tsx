// In a session's frame, a plain press on a link to a thing (in an answer, a question, a to-do, any card) opens it in a tab
// beside the chat, as the card "Showed something" does, or shows its tab already open; the chat keeps its place
// (`chat-stays.tsx`). Pi Roam would leave the chat for the thing's own page, or open it in a new browser tab.
import { useLinkHref } from "@earendil-works/pi-roam/v1/web";
import { useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useRef } from "react";
import { pressedThing } from "../shared/thing-links.ts";

/** Takes the presses in the session frame around it; drawn once per frame, with its share button. */
export function ThingsBeside() {
	const side = useSessionSide();
	const root = useLinkHref()("/");
	const at = useRef<HTMLSpanElement>(null);
	useEffect(() => {
		// Pi Roam's frame of a session: its chat and what stands beside it. Its listener comes before the page's own.
		const frame = at.current?.closest("[data-coding-session]");
		if (side === undefined || frame == null) return;
		const press = (event: Event) => {
			const pressed = pressedThing(event as MouseEvent, root);
			if (pressed === undefined) return;
			event.preventDefault();
			side.open(pressed.thing);
		};
		frame.addEventListener("click", press);
		return () => frame.removeEventListener("click", press);
	}, [side, root]);
	return <span hidden ref={at} />;
}
