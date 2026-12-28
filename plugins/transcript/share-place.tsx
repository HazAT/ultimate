// Pi Roam's share button inside the message box, beside the microphone, instead of on a line of its own above it. It is Pi
// Roam's own button with its sheet, and only its place is ours: an element that moves on the page while React keeps what
// it draws, so an open sheet stays when the message box goes.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { createPortal, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ComponentType, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { Guard } from "../shared/guard.tsx";
import { ChatStays } from "./chat-stays.tsx";
import styles from "./share-place.module.css";
import { ThingsBeside } from "./things-beside.tsx";

type Of = { readonly session: SessionId };
type Place = Of & { readonly element: HTMLElement };

let places: readonly Place[] = [];
const listeners = new Set<() => void>();
const setPlaces = (next: readonly Place[]) => {
	places = next;
	for (const each of listeners) each();
};
const subscribe = (listener: () => void) => {
	listeners.add(listener);
	return () => void listeners.delete(listener);
};

/** The place in every message box; it stays empty where the chat has no share button, as in a thread's. */
export function SharePlace({ where: { session } }: ComposerButtonProps) {
	const at = useRef<HTMLSpanElement>(null);
	useLayoutEffect(() => {
		if (session === undefined) return;
		const place = { session, element: at.current! };
		setPlaces([...places, place]);
		return () => setPlaces(places.filter((each) => each !== place));
	}, [session]);
	return (
		<span className={styles.place} data-ultimate-share-place="" ref={at}>
			{/* Other plugins draw their sign into it, found by this name. */}
			<span className={styles.signs} data-ultimate-box-signs="" />
		</span>
	);
}

type Props = Of & { readonly BuiltIn: ComponentType<Of> };

export function PlacedShare({ BuiltIn, session }: Props) {
	return (
		<>
			<Guard fallback={null} what="links to things beside the chat">
				<ThingsBeside />
			</Guard>
			<Guard fallback={null} what="the chat's place as a tab opens beside it">
				<ChatStays />
			</Guard>
			<Guard fallback={<BuiltIn session={session} />} what="the share button's place">
				<Placed BuiltIn={BuiltIn} session={session} />
			</Guard>
		</>
	);
}

const NOTHING = [] as const;

function Placed({ BuiltIn, session }: Props) {
	const line = useRef<HTMLSpanElement>(null);
	const [home] = useState(() => {
		const element = document.createElement("div");
		element.className = styles.home!;
		// As the buttons beside it: a press leaves the caret where it was.
		element.addEventListener("mousedown", (event) => event.preventDefault());
		return element;
	});
	const [inTour, setInTour] = useState(false);
	const all = useSyncExternalStore(subscribe, () => places);
	const main = useMainConversation(session);
	const chat = main.kind === "ready" ? { session, conversation: main.main } : undefined;
	const feed = useHeld(AgentConversation, chat, NOTHING);
	const writes = feed.kind === "ready" && feed.held.can.send !== undefined;
	useLayoutEffect(() => {
		const from = line.current;
		if (from === null) return;
		// Pi Roam's tour points at the button above the message box.
		if (from.closest("[data-tour-share]") !== null) return setInTour(true);
		const dock = from.closest("[data-main-foot]");
		const own = all.filter((place) => place.session === session);
		const place =
			own.find(({ element }) => element.closest("[data-main-foot]") === dock) ??
			// A phone's menu of the buttons that don't fit beside Send.
			own.find(({ element }) => element.closest("[data-composer-more-popup]") !== null);
		// Who may write gets the message box a moment later: until then it is nowhere, so nothing jumps.
		if (place !== undefined) place.element.prepend(home);
		else if (writes) home.remove();
		else from.append(home);
	}, [all, home, session, writes]);
	if (inTour) return <BuiltIn session={session} />;
	return (
		<>
			<span className={styles.line} data-ultimate-share-line="" ref={line} />
			{createPortal(<BuiltIn session={session} />, home)}
		</>
	);
}
