// What a chat waits for while its agent rests, in one card right above the message box: its tests in the background, and
// the branch its own waits for. Everybody who may read the chat has it, so it is no part of the message box.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { createPortal } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { useWaitsFor, WaitsRow } from "../branches/contract.web.ts";
import { TestRows, useRunningTests } from "../crew/contract.web.ts";
import { Guard } from "../shared/guard.tsx";
import { SectionCard } from "../shared/section-card.tsx";
import styles from "./underway.module.css";

type Of = { readonly session: SessionId };

export const Underway = ({ session }: Of) => (
	<Guard fallback={null} what="what runs in the background">
		<Card session={session} />
	</Guard>
);

function Card({ session }: Of) {
	const tests = useRunningTests(session);
	const waitsFor = useWaitsFor(session);
	if (tests.length === 0 && waitsFor === undefined) return null;
	return (
		<InDock>
			<SectionCard className={styles.card!}>
				<TestRows session={session} tests={tests} />
				{waitsFor === undefined ? null : <WaitsRow branch={waitsFor} />}
			</SectionCard>
		</InDock>
	);
}

/** Pi Roam's line for the helpers has the height of one line: `children` go below it, into an element of ours in the dock. */
function InDock({ children }: { readonly children: ReactNode }) {
	const at = useRef<HTMLSpanElement>(null);
	const [place, setPlace] = useState<HTMLElement>();
	useLayoutEffect(() => {
		const dock = at.current?.closest("[data-main-foot]");
		let line: Element | null = at.current;
		while (line && line.parentElement !== dock) line = line.parentElement;
		if (!dock || !line) return;
		const own = document.createElement("div");
		own.dataset.ultimateUnderway = "";
		line.after(own);
		setPlace(own);
		return () => own.remove();
	}, []);
	return place === undefined ? <span hidden ref={at} /> : createPortal(children, place);
}
