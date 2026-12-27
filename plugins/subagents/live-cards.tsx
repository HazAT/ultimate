// What a subagent does right now, on the card of its start in a chat, and how it stands once it is done. The card is Pi Roam's
// and offers no place for a part, so it is found on the page by its `data-subagent-card`, which holds the subagent's name.
// While a script waits for a subagent's answer Pi Roam has only a line for it: there stands a card like it, by the line's name.
// Where these change, Pi Roam's own show.
import { FileCard, IconButton } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { SubagentRow } from "@earendil-works/pi-roam/v1/sessions";
import { createPortal, OpenInFullIcon, SmartToyIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { useOpenConversation } from "@earendil-works/pi-roam/v1/web/transcript";
import { type CSSProperties, type ReactNode, useCallback, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { failureWords } from "../shared/failure.ts";
import { guarded } from "../shared/guard.tsx";
import { LiveWork } from "../transcript/contract.web.ts";
import { messages } from "./messages.ts";
import { Standing } from "./parts.tsx";
import { failureOf, stateOf } from "./standing.ts";
import styles from "./subagents.module.css";

type Of = { readonly session: SessionId; readonly conversation: ConversationKey };
type Card = {
	readonly name: string;
	readonly place: HTMLElement;
	readonly key: number;
	/** The line of a start still waited for, which has no card yet. */
	readonly waits: boolean;
};

const CARD = "[data-subagent-card]";
const LINE = '[data-transcript-step-row="pi__subagents__tools__spawn"]';
const EITHER = `${CARD}, ${LINE}`;
const SUBAGENTS = ["subagents"] as const;
let keys = 0;

/** Stands beside the chat of `conversation`, for the cards in it. */
export const LiveCards = guarded("what subagents do, on their cards", Cards);

function Cards({ session, conversation }: Of) {
	const at = useRef<HTMLSpanElement>(null);
	const [cards, setCards] = useState<readonly Card[]>([]);
	useLayoutEffect(() => {
		const pane = at.current!.parentElement!;
		const places = new Map<Element, Card>();
		const look = (): readonly Card[] => {
			const now = pane.querySelectorAll(`[data-transcript="${conversation}"] :is(${EITHER})`);
			const found = new Set<Element>(now);
			for (const [card, { place }] of places)
				if (!found.has(card)) {
					place.remove();
					places.delete(card);
				}
			for (const card of now) {
				if (places.has(card)) continue;
				const waits = card.matches(LINE);
				const name = waits ? card.querySelector("bdi")?.textContent : card.getAttribute("data-subagent-card");
				const into = waits ? card.closest("[data-transcript-shown], [data-transcript-call]") : card;
				if (!name || into === null) continue;
				const place = document.createElement("div");
				place.setAttribute(waits ? "data-ultimate-subagent-waits" : "data-ultimate-subagent-now", "");
				into.append(place);
				// It grows and folds up: the reader's place is kept by what stands around it.
				into.closest<HTMLElement>("[data-row-key]")?.style.setProperty("overflow-anchor", "none");
				places.set(card, { name, place, key: keys++, waits });
			}
			return [...places.values()];
		};
		// A chat changes with each word: only what brings or takes a card counts.
		const rows = new MutationObserver((changes) => {
			for (const { addedNodes, removedNodes } of changes)
				for (const node of [...addedNodes, ...removedNodes])
					if (node instanceof Element && (node.matches(EITHER) || node.querySelector(EITHER) !== null))
						// Before the browser paints Pi Roam's.
						return flushSync(() => setCards(look()));
		});
		rows.observe(pane, { childList: true, subtree: true });
		setCards(look());
		return () => {
			rows.disconnect();
			for (const { place } of places.values()) place.remove();
		};
	}, [conversation]);
	return (
		<>
			<span hidden ref={at} />
			{cards.length === 0 ? null : <Placed cards={cards} session={session} />}
		</>
	);
}

function Placed({ session, cards }: { readonly session: SessionId; readonly cards: readonly Card[] }) {
	const hold = useSessionAgent(session, SUBAGENTS);
	if (hold.kind !== "ready") return null;
	const { rows } = hold.held.data.subagents;
	return cards.map(({ name, place, key, waits }) => {
		// By its name, as Pi Roam's card finds the one it opens; an archived one's keeps Pi Roam's word.
		const row = rows.find((each) => each.name === name);
		const now = row && <Now row={row} session={session} />;
		return row && createPortal(waits ? <Waiting row={row}>{now}</Waiting> : now, place, key);
	});
}

/** The card Pi Roam draws once the subagent's start is over. */
function Waiting({ row, children }: { readonly row: SubagentRow; readonly children: ReactNode }) {
	const { t } = useMessages(messages);
	const open = useOpenConversation();
	const press = open && (() => open(row.conversation));
	return (
		<FileCard.Root className={styles.waiting}>
			<FileCard.Icon>
				<SmartToyIcon />
			</FileCard.Icon>
			<FileCard.Title render={press && <button onClick={press} type="button" />}>{row.name}</FileCard.Title>
			{press && (
				<FileCard.Actions>
					<IconButton
						aria-label={t("openOne", row.name)}
						data-subagent-card-open=""
						hierarchy="tertiary"
						onClick={press}
					>
						<OpenInFullIcon />
					</IconButton>
				</FileCard.Actions>
			)}
			{children}
		</FileCard.Root>
	);
}

function Now({ session, row }: { readonly session: SessionId; readonly row: SubagentRow }) {
	const state = stateOf(row);
	// How high it was while it worked, in px: what folds up once it is done.
	const [worked, setWorked] = useState<number>();
	const room = useCallback((element: HTMLElement | null) => {
		if (element !== null) return measure(element, setWorked);
	}, []);
	const work = row.run.kind === "busy" ? row.run.work : undefined;
	const standing = <Standing row={row} />;
	return state === "working" ? (
		<div className={styles.now} ref={room}>
			<LiveWork conversation={row.conversation} lines={3} session={session} since={work?.startedAt}>
				{standing}
			</LiveWork>
		</div>
	) : (
		<>
			<span className={styles.ended}>
				{standing}
				{state === "failed" ? <span className={styles.why}>{failureWords(failureOf(row))}</span> : null}
			</span>
			{worked === undefined ? null : (
				<span className={styles.folding} style={{ "--was": `${worked}px` } as CSSProperties} />
			)}
		</>
	);
}

/** Follows `element`'s height until it is taken away. */
function measure(element: HTMLElement, set: (height: number) => void) {
	const sizes = new ResizeObserver(() => set(element.offsetHeight));
	sizes.observe(element);
	return () => sizes.disconnect();
}
