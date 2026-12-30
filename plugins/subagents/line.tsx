// The line above the message box, in place of Pi Roam's chip: which subagent works, in which role and for how long, or how
// many stand how. A press opens their list over the chat.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { SubagentRow } from "@earendil-works/pi-roam/v1/sessions";
import { Popover, useMessages, usePopup } from "@earendil-works/pi-roam/v1/web";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { type OpenConversation, useOpenConversation } from "@earendil-works/pi-roam/v1/web/transcript";
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { ChangesKey } from "../branches/contract.web.ts";
import { useTask } from "../crew/contract.web.ts";
import { Chevron } from "../shared/icons.tsx";
import { ShownInBox } from "../transcript/contract.web.ts";
import { WaitingKey } from "../unread/contract.web.ts";
import { SubagentList } from "./list.tsx";
import { messages } from "./messages.ts";
import { Role, Standing, Tile } from "./parts.tsx";
import { atWork, stateOf } from "./standing.ts";
import styles from "./subagents.module.css";
import { Underway } from "./underway.tsx";

const SUBAGENTS = ["subagents"] as const;

/** In every chat's dock, also a reader's without a message box: what else runs for the chat stands below it. */
export const SubagentsDock = ({ session }: { readonly session: SessionId }) => (
	<>
		<SubagentsLine session={session} />
		<Underway session={session} />
	</>
);

/**
 * The shelf over the chat's foot, in this order: the key to what waits for the reader further up, the helpers' line, then on a
 * phone the keys to what the chat showed and to a coordinator's changes, as at a chat's top right on a desktop. What floats at
 * its end gets room there (`subagents.module.css`).
 */
function SubagentsLine({ session }: { readonly session: SessionId }) {
	const shelf = useRef<HTMLDivElement>(null);
	const arrow = useArrowShown(shelf);
	return (
		<div className={styles.shelf} data-arrow={arrow ? "" : undefined} data-ultimate-shelf="" ref={shelf}>
			<WaitingKey session={session} />
			<Subagents session={session} />
			<ShownInBox session={session} />
			<ChangesKey at="box" session={session} />
		</div>
	);
}

/**
 * Whether Pi Roam's arrow to the chat's end shows, which `ultimate.transcript` puts at the shelf's end. It is the chat's list's
 * own, so its attribute is watched: CSS could only ask the whole chat, anew with each word that comes in.
 */
function useArrowShown(shelf: RefObject<HTMLDivElement | null>): boolean {
	const [shown, setShown] = useState(false);
	useEffect(() => {
		const element = shelf.current!;
		// The chat's list may come after the shelf, and comes anew with another conversation: looked for at each change.
		const look = () => {
			let chat = element.parentElement;
			while (chat !== null && chat.querySelector("[data-transcript]") === null) chat = chat.parentElement;
			setShown(
				chat?.querySelector("[data-transcript] [data-transcript-to-end]")?.hasAttribute("data-shown") === true,
			);
		};
		look();
		const observer = new MutationObserver(look);
		observer.observe(element.closest("[data-frame]") ?? document.body, {
			subtree: true,
			attributeFilter: ["data-shown"],
		});
		return () => observer.disconnect();
	}, [shelf]);
	return shown;
}

function Subagents({ session }: { readonly session: SessionId }) {
	const hold = useSessionAgent(session, SUBAGENTS);
	const open = useOpenConversation();
	if (hold.kind !== "ready" || open === undefined) return null;
	const { rows } = hold.held.data.subagents;
	return rows.length === 0 ? null : <Line open={open} rows={rows} session={session} />;
}

type LineProps = {
	readonly session: SessionId;
	readonly rows: readonly SubagentRow[];
	readonly open: OpenConversation;
};

function Line({ session, rows, open }: LineProps) {
	const { t } = useMessages(messages);
	const popup = usePopup();
	const { onOpenChange } = popup;
	const line = useRef<HTMLDivElement>(null);
	// The list stands above the line and is as wide as the message box, also where buttons beside the line make it shorter.
	const anchor = useCallback(() => {
		const element = line.current;
		if (element === null) return null;
		return {
			contextElement: element,
			getBoundingClientRect: () => {
				const { top, height } = element.getBoundingClientRect();
				const { left, width } = (element.closest("[data-main-foot]") ?? element).getBoundingClientRect();
				return new DOMRect(left, top, width, height);
			},
		};
	}, []);
	const list = useRef<HTMLDivElement>(null);
	// The focus goes back to the button, but not when a press in the list opened a tab.
	const toTab = useRef(false);
	const finalFocus = useCallback(() => {
		const stays = !toTab.current;
		toTab.current = false;
		return stays;
	}, []);
	const onOpen = useCallback(
		(conversation: ConversationKey) => {
			toTab.current = true;
			onOpenChange(false);
			open(conversation);
		},
		[onOpenChange, open],
	);
	return (
		<div className={styles.line} data-subagents-bar="" ref={line}>
			<Popover.Root popup={popup}>
				<Popover.Trigger className={styles.button} data-subagents-summary="" data-ultimate-key="">
					<Summary rows={useSettled(rows)} session={session} />
					<Chevron />
				</Popover.Trigger>
				<Popover.Portal>
					<Popover.Positioner
						align="start"
						anchor={anchor}
						className={styles.place}
						collisionAvoidance={{ side: "none" }}
						side="top"
					>
						{/* The list itself takes the focus: no row looks chosen before somebody chose one. */}
						<Popover.Popup
							className={styles.popup}
							data-subagents-list=""
							finalFocus={finalFocus}
							initialFocus={list}
							ref={list}
						>
							<Popover.Title className={styles.title}>{t("title")}</Popover.Title>
							<SubagentList onOpen={onOpen} session={session} />
						</Popover.Popup>
					</Popover.Positioner>
				</Popover.Portal>
			</Popover.Root>
		</div>
	);
}

/** A report is often answered at once: this long after the last run ended, the line still says what it said. */
const SETTLE = 1500;

function useSettled(rows: readonly SubagentRow[]): readonly SubagentRow[] {
	const working = rows.some(atWork);
	const [rested, setRested] = useState(rows);
	useEffect(() => {
		if (working) return setRested(rows);
		const timer = setTimeout(() => setRested(rows), SETTLE);
		return () => clearTimeout(timer);
	}, [rows, working]);
	return working || !rested.some(atWork) ? rows : rested;
}

type SummaryProps = { readonly session: SessionId; readonly rows: readonly SubagentRow[] };

/** The one there is, or the one at work, by name; else all of them in numbers. */
function Summary({ session, rows }: SummaryProps) {
	const { t } = useMessages(messages);
	const working = rows.filter(atWork);
	const [one] = rows.length === 1 ? rows : working.length === 1 ? working : [];
	const others = rows.filter((row) => row !== one);
	const counts = [
		{ of: "working", count: others.filter(atWork).length },
		{ of: "failed", count: others.filter((row) => stateOf(row) === "failed").length },
		{ of: "done", count: others.filter((row) => ["done", "stopped"].includes(stateOf(row))).length },
	] as const;
	return (
		<>
			{one === undefined ? (
				<>
					<Tile state={working.length > 0 ? "working" : "done"} task={null} />
					<span className={styles.name}>{t("title")}</span>
				</>
			) : (
				<One row={one} session={session} />
			)}
			{counts.map(({ of, count }) =>
				count === 0 ? null : (
					<span className={styles.count} data-state={of} key={of}>
						<span>{t(`${of}Count`, count)}</span>
					</span>
				),
			)}
		</>
	);
}

function One({ session, row }: { readonly session: SessionId; readonly row: SubagentRow }) {
	const task = useTask({ session, conversation: row.conversation });
	return (
		<>
			<Tile state={stateOf(row)} task={task} />
			<span className={styles.name}>{row.name}</span>
			<Role task={task} />
			<Standing row={row} />
		</>
	);
}
