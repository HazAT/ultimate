// Send, which becomes Undo for a moment, and sends at once when it is held.
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { type PointerEvent, useEffect, useRef, useState } from "react";
import { Return } from "../shared/icons.tsx";
import styles from "./ask.module.css";
import { UNDO_MS } from "./contract.ts";
import { messages } from "./messages.ts";

const HOLD_MS = 1_000;
/** With reduced motion the fill moves in steps this long. */
const STEP_MS = 250;

/** `uploading`: it waits for its files. */
export type Phase = "answering" | "uploading" | "undo" | "sending";

/** Fills its button over `duration`, `done` ms of it gone already. */
function Fill({ duration, done = 0 }: { readonly duration: number; readonly done?: number }) {
	const fill = useRef<HTMLSpanElement>(null);
	const [from] = useState(done);
	useEffect(() => {
		const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
		const animation = fill.current?.animate([{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }], {
			duration,
			easing: reduced ? `steps(${duration / STEP_MS})` : "linear",
			fill: "both",
		});
		if (animation) animation.currentTime = from;
		return () => animation?.cancel();
	}, [duration, from]);
	return <span aria-hidden="true" className={styles.fill} data-ask-fill="" ref={fill} />;
}

export function SendButton(props: {
	readonly phase: Phase;
	/** When the answer goes, while it can be taken back. */
	readonly sendsAt: number;
	readonly disabled: boolean;
	readonly label: string;
	readonly onSend: () => void;
	readonly onSendNow: () => void;
	readonly onUndo: () => void;
}) {
	const { phase, sendsAt, disabled, label, onSend, onSendNow, onUndo } = props;
	const { t } = useMessages(messages);
	const [holding, setHolding] = useState(false);
	const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
	const pointer = useRef<number>(undefined);
	/** The click that ends a hold is none of its own. */
	const held = useRef(false);
	const now = useRef(onSendNow);
	now.current = onSendNow;
	const answering = phase === "answering";
	const stop = () => {
		clearTimeout(timer.current);
		pointer.current = undefined;
		setHolding(false);
	};
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new phase ends a hold.
	useEffect(() => {
		setHolding(false);
		return () => clearTimeout(timer.current);
	}, [phase]);
	useEffect(() => {
		if (!holding) return;
		// A second finger ends it.
		const other = (event: globalThis.PointerEvent) => {
			if (event.pointerId === pointer.current) return;
			clearTimeout(timer.current);
			setHolding(false);
		};
		window.addEventListener("pointerdown", other, { capture: true });
		return () => window.removeEventListener("pointerdown", other, { capture: true });
	}, [holding]);
	const press = (event: PointerEvent) => {
		held.current = false;
		if (!event.isPrimary || event.button !== 0 || disabled || !answering) return;
		pointer.current = event.pointerId;
		setHolding(true);
		timer.current = setTimeout(() => {
			stop();
			held.current = true;
			now.current();
		}, HOLD_MS);
	};
	const move = ({ currentTarget, clientX, clientY }: PointerEvent) => {
		if (!holding) return;
		const { left, right, top, bottom } = currentTarget.getBoundingClientRect();
		if (clientX < left || clientX > right || clientY < top || clientY > bottom) stop();
	};
	const status = phase === "answering" ? t("undo") : t(phase);
	return (
		<button
			aria-label={answering ? label : status}
			className={styles.send}
			data-ask-send={phase}
			disabled={disabled || phase === "sending"}
			onClick={(event) => {
				if (held.current && event.detail !== 0) {
					held.current = false;
					return;
				}
				if (phase === "undo" || phase === "uploading") onUndo();
				else if (answering) onSend();
			}}
			onKeyDown={(event) => {
				// Enter means send, also where the button says Undo. Held down, it only counts once.
				if (event.key !== "Enter" || !(event.repeat || phase === "undo")) return;
				event.preventDefault();
				if (!event.repeat) onSendNow();
			}}
			onContextMenu={(event) => event.preventDefault()}
			onPointerCancel={stop}
			onPointerDown={press}
			onPointerLeave={stop}
			onPointerMove={move}
			onPointerUp={stop}
			title={phase === "undo" || phase === "uploading" ? t("undoHint") : t("sendHint")}
			type="button"
		>
			{holding ? <Fill duration={HOLD_MS} /> : null}
			{phase === "undo" ? <Fill done={Math.max(0, UNDO_MS - (sendsAt - Date.now()))} duration={UNDO_MS} /> : null}
			{/* Both words keep their room, so that nothing moves under the finger. */}
			<span className={styles.faces}>
				<span aria-hidden={answering} data-hidden={answering ? "" : undefined}>
					{phase === "sending" ? null : <Return />}
					{status}
				</span>
				<span aria-hidden={!answering} data-hidden={answering ? undefined : ""}>
					{label}
				</span>
			</span>
		</button>
	);
}
