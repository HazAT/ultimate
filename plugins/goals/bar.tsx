// The open goal above the message box of @ultimate's chat: how many criteria are met and what it is about, in one line, and
// the hands-off switch beside it. A press on the line opens the goal over the chat.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { Popover, useAction, useMe, useMessages, usePopup } from "@earendil-works/pi-roam/v1/web";
import { useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useRef } from "react";
import { AboveComposer, inMainChat } from "../shared/above-composer.tsx";
import { eventLink } from "../shared/event-card.tsx";
import { unmarked } from "../shared/first-words.ts";
import { Chevron, Flag, Out } from "../shared/icons.tsx";
import styles from "./bar.module.css";
import type { Criterion, Goal } from "./contract.ts";
import { needsPerson } from "./goal.ts";
import { messages } from "./messages.ts";
import { useGoals } from "./use-goals.ts";
import { OpenGoal } from "./view.tsx";

export const GoalBar = inMainChat(Bar);

function Bar({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const popup = usePopup();
	const side = useSessionSide();
	const line = useRef<HTMLDivElement>(null);
	const details = useRef<HTMLDivElement>(null);
	// The focus goes back to the line, but not when a press opened the goal's page.
	const toPage = useRef(false);
	const finalFocus = useCallback(() => {
		const stays = !toPage.current;
		toPage.current = false;
		return stays;
	}, []);
	const found = useGoals(session);
	const me = useMe();
	const action = useAction(found?.held);
	const goal = found?.board.goals.find(({ end }) => end === null);
	// A coordinator's chat reaches the project's goals too, but they are @ultimate's.
	if (found === undefined || goal === undefined || found.board.session !== session) return null;
	const { thing, held, board } = found;
	const { may } = board;
	const own = me?.kind === "person" && [goal.by.person, goal.handsOff?.person].includes(me.person);
	const write = may === "edit" || (may === "start" && own) ? held.can.write : undefined;
	const on = goal.handsOff !== null && !goal.handsOff.lost;
	const switchTo = (next: boolean) =>
		void action.run((ctx) => write!.press({ goal: goal.goal, press: { kind: "handsOff", on: next } }, ctx));
	const open = () => {
		toPage.current = true;
		popup.onOpenChange(false);
		side?.open(thing);
	};
	return (
		<AboveComposer>
			<div className={styles.line} ref={line}>
				<Popover.Root popup={popup}>
					<Popover.Trigger className={styles.bar} data-goals-bar={goal.goal} data-ultimate-key="">
						<Progress goal={goal} />
						<Chevron />
					</Popover.Trigger>
					<Popover.Portal>
						<Popover.Positioner
							align="start"
							anchor={line}
							className={styles.place}
							collisionAvoidance={{ side: "none" }}
							side="top"
						>
							{/* It takes the focus itself: no button in it looks chosen. */}
							<Popover.Popup
								className={styles.popup}
								data-goals-details=""
								finalFocus={finalFocus}
								initialFocus={details}
								ref={details}
							>
								<header className={styles.head}>
									<Popover.Title className={styles.title}>{t("goal")}</Popover.Title>
									{side === undefined ? null : (
										<button className={eventLink} onClick={open} type="button">
											<Out />
											<span>{t("open")}</span>
										</button>
									)}
								</header>
								<OpenGoal folded goal={goal} handsOff={false} held={held} key={goal.goal} may={board.may} />
							</Popover.Popup>
						</Popover.Positioner>
					</Popover.Portal>
				</Popover.Root>
				<button
					aria-checked={on}
					className={styles.switch}
					data-goals-switch=""
					data-ultimate-key=""
					disabled={write === undefined || action.pending}
					onClick={() => switchTo(!on)}
					role="switch"
					title={action.error ?? t("handsOffLine")}
					type="button"
				>
					<span aria-hidden="true" className={styles.knob} />
					{t("handsOff")}
				</button>
			</div>
		</AboveComposer>
	);
}

function Progress({ goal }: { readonly goal: Goal }) {
	const { t } = useMessages(messages);
	const { text, criteria, handsOff, waiting } = goal;
	const count = (of: Criterion["state"]) => criteria.filter(({ state }) => state === of).length;
	const [met, blocked] = [count("met"), count("blocked")];
	// Why it needs a person, before what it is.
	const why =
		waiting !== ""
			? waiting
			: handsOff?.lost
				? t("lost", handsOff.name)
				: needsPerson(goal)
					? t("noReminder")
					: undefined;
	return (
		<>
			<span className={styles.state} data-state={why === undefined ? undefined : "waiting"}>
				<Flag />
				{t(waiting !== "" ? "paused" : "goal")}
			</span>
			{criteria.length === 0 ? null : (
				<>
					<span aria-hidden="true" className={styles.track}>
						{/* What is met first, whatever its place in the list: so it fills like a bar. */}
						{(["met", "blocked", "open"] as const).flatMap((state) =>
							criteria
								.filter((one) => one.state === state)
								.map(({ text }) => <span data-state={state} key={text} />),
						)}
					</span>
					<span className={styles.count}>
						<span aria-hidden="true">
							{met}/{criteria.length}
						</span>
						<span className={styles.said}>{t("metOf", met, criteria.length)}</span>
					</span>
				</>
			)}
			{blocked === 0 ? null : <span className={styles.blocked}>{t("blockedCount", blocked)}</span>}
			<span className={styles.text}>{unmarked((why ?? text).slice(0, LINE))}</span>
		</>
	);
}

/** More than fits on the line. */
const LINE = 300;
