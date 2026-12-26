// The terminal somebody opened from a card, over the page: the whole screen on a phone. Only they see it. Hiding it leaves
// the command running, and it shows again from the card.
import { BACKGROUND_CONTEXT, isChordError, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { type Held, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type FormEvent, type PointerEvent, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Elapsed } from "../shared/elapsed.tsx";
import { Chevron } from "./icons.tsx";
import styles from "./todo.module.css";
import type { Todo, TodoView } from "./todo.ts";
import { Conceal, Enter, Reveal, Terminal } from "./todo-icons.tsx";
import { todoMessages as messages } from "./todo-messages.ts";
import { linkIn, openScreen, type Screen } from "./todo-screen.ts";

export type HeldTodo = Held<typeof Todo, readonly ["view"]>;

/** Keys that a phone's keyboard lacks; an arrow is what stands behind its `ESC [`. */
const KEYS = [
	{ label: "esc", keys: "\x1b" },
	{ label: "tab", keys: "\t" },
	{ label: "^C", keys: "\x03" },
	{ label: "←", arrow: "D" },
	{ label: "↑", arrow: "A" },
	{ label: "↓", arrow: "B" },
	{ label: "→", arrow: "C" },
] as const;

/** How long it waits before it tries again, in ms. */
const AGAIN = 1_000;

export function TodoTerminal(props: { readonly held: HeldTodo; readonly view: TodoView; readonly onHide: () => void }) {
	const { view, onHide } = props;
	const { t } = useMessages(messages);
	const touch = useTouch();
	const dialog = useRef<HTMLDialogElement>(null);
	const place = useRef<HTMLDivElement>(null);
	const screen = useRef<Screen>(undefined);
	const send = useRef<(keys: string) => void>(() => {});
	const held = useRef(props.held);
	held.current = props.held;
	const [link, setLink] = useState<string>();
	const [stands, setStands] = useState<"connecting" | "here" | "away" | "gone">("connecting");
	const [sure, setSure] = useState(false);
	const { state } = view;

	useEffect(() => {
		const element = dialog.current!;
		element.showModal();
		return () => element.close();
	}, []);
	useVisibleHeight(dialog);
	useEffect(() => {
		const host = place.current!;
		const end = new AbortController();
		const { signal } = end;
		const ctx = withAbortSignal(signal, BACKGROUND_CONTEXT);
		const run = async () => {
			const shown = await openScreen(host, signal);
			screen.current = shown;
			if (touch && shown.textarea) shown.textarea.disabled = true;
			// In order: one write on its way, the rest behind it.
			let queued = "";
			let writing = false;
			const flush = async () => {
				if (writing) return;
				writing = true;
				while (queued !== "" && !signal.aborted) {
					const keys = queued;
					queued = "";
					// Lost while the connection is: a key that arrives late would be typed into something else.
					await held.current.plain.type({ keys }, ctx).catch(() => signal.aborted || setStands("away"));
				}
				writing = false;
			};
			send.current = (keys) => {
				queued += keys;
				void flush();
			};
			shown.onData((keys) => send.current(keys));
			shown.attachCustomKeyEventHandler((event) => {
				const command = (event.ctrlKey || event.metaKey) && !event.altKey;
				// The browser copies what is selected, and pastes.
				return !(command && ((event.key === "c" && shown.hasSelection()) || event.key === "v"));
			});
			if (!touch) shown.focus();
			let size = "";
			let from = 0;
			while (!signal.aborted) {
				const { cols, rows } = shown;
				try {
					if (size !== `${cols}x${rows}`) {
						await held.current.plain.resize({ cols, rows }, ctx);
						size = `${cols}x${rows}`;
						// It answers, though it may show nothing new for long.
						setStands("here");
					}
					const read = await held.current.plain.read({ from }, ctx);
					if (read.from > from) shown.reset();
					from = read.from + read.bytes.length;
					if (read.bytes.length > 0) shown.write(read.bytes, () => signal.aborted || setLink(linkIn(shown)));
					if (read.ended) return;
				} catch (error) {
					if (signal.aborted) return;
					if (isChordError(error, "forbidden") || isChordError(error, "invalid")) return setStands("gone");
					size = "";
					setStands((now) => (now === "connecting" ? now : "away"));
					await new Promise((next) => setTimeout(next, AGAIN));
				}
			}
		};
		run().catch(() => signal.aborted || setStands("gone"));
		return () => end.abort();
	}, [touch]);

	const ended = state.kind === "ran";
	const how = ended
		? state.stopped || state.exitCode === null
			? t("endedOther")
			: state.exitCode === 0
				? t("endedWell")
				: t("endedBadly", state.exitCode)
		: stands === "here"
			? undefined
			: t(stands);
	const said = ended && view.run?.sees !== "nobody" ? `${how} ${t("agentKnows")}` : how;
	return (
		<dialog
			aria-label={t("terminal")}
			className={styles.terminal}
			data-todo-terminal={state.kind}
			onCancel={(event) => {
				event.preventDefault();
				onHide();
			}}
			ref={dialog}
		>
			<header className={styles.bar}>
				<Terminal />
				<span className={styles.name}>{view.title}</span>
				{state.kind === "running" ? <Elapsed className={styles.took} since={state.at} /> : null}
				{state.kind === "running" ? (
					<button
						className={styles.quiet}
						data-sure={sure ? "" : undefined}
						data-todo-stop=""
						onBlur={() => setSure(false)}
						onClick={() => {
							setSure(!sure);
							if (sure) void props.held.plain.stop({}, BACKGROUND_CONTEXT).catch(() => setStands("away"));
						}}
						type="button"
					>
						{sure ? t("stopSure") : t("stop")}
					</button>
				) : null}
				<button
					aria-label={ended ? t("close") : t("hide")}
					className={styles.hide}
					data-todo-hide=""
					onClick={onHide}
					title={ended ? t("close") : t("hide")}
					type="button"
				>
					<Chevron />
				</button>
			</header>
			<div className={styles.screen}>
				<div className={styles.place} ref={place} />
			</div>
			{link === undefined ? null : (
				<a className={styles.link} data-todo-link="" href={link} rel="noreferrer" target="_blank">
					<span>{t("link")}</span>
					<span className={styles.address}>{link}</span>
				</a>
			)}
			{said === undefined ? null : (
				<footer
					className={styles.said}
					data-bad={ended && state.exitCode !== 0 ? "" : undefined}
					aria-live="polite"
				>
					<span>{said}</span>
					{ended ? (
						<button
							className={styles.main}
							data-todo-close=""
							data-ultimate-key=""
							onClick={onHide}
							type="button"
						>
							{t("close")}
						</button>
					) : null}
				</footer>
			)}
			{touch && !ended ? (
				<Typing
					arrow={(letter) =>
						send.current(`\x1b${screen.current?.modes.applicationCursorKeysMode ? "O" : "["}${letter}`)
					}
					send={(keys) => send.current(keys)}
				/>
			) : null}
		</dialog>
	);
}

/**
 * What a finger types with: a field that sends its line with Enter. It starts hidden, as a password's: so no keyboard
 * learns, corrects or shows what is typed.
 */
function Typing({ send, arrow }: { readonly send: (keys: string) => void; readonly arrow: (letter: string) => void }) {
	const { t } = useMessages(messages);
	const [text, setText] = useState("");
	const [plain, setPlain] = useState(false);
	/** The phone's keyboard stays while a key is pressed. */
	const keep = (event: PointerEvent) => event.preventDefault();
	const enter = (event: FormEvent) => {
		event.preventDefault();
		send(`${text}\r`);
		setText("");
	};
	return (
		<div className={styles.typing}>
			<div aria-label={t("keys")} className={styles.keys} role="toolbar">
				{KEYS.map((key) => (
					<button
						data-ultimate-key=""
						key={key.label}
						onClick={() => ("arrow" in key ? arrow(key.arrow) : send(key.keys))}
						onPointerDown={keep}
						type="button"
					>
						{key.label}
					</button>
				))}
			</div>
			<form autoComplete="off" className={styles.line} onSubmit={enter}>
				<input
					aria-label={t("type")}
					autoCapitalize="off"
					autoComplete="off"
					autoCorrect="off"
					data-1p-ignore=""
					data-todo-type=""
					enterKeyHint="send"
					onChange={(event) => setText(event.target.value)}
					placeholder={t("type")}
					spellCheck={false}
					type={plain ? "text" : "password"}
					value={text}
				/>
				<button
					aria-label={plain ? t("conceal") : t("reveal")}
					aria-pressed={plain}
					className={styles.eye}
					onClick={() => setPlain(!plain)}
					onPointerDown={keep}
					type="button"
				>
					{plain ? <Conceal /> : <Reveal />}
				</button>
				<button
					aria-label={t("enter")}
					className={styles.enter}
					data-todo-enter=""
					data-ultimate-key=""
					onPointerDown={keep}
					type="submit"
				>
					<Enter />
				</button>
			</form>
		</div>
	);
}

/** Whether a finger is what points here. */
const COARSE = "(pointer: coarse)";
const useTouch = () =>
	useSyncExternalStore(
		(changed) => {
			const query = matchMedia(COARSE);
			query.addEventListener("change", changed);
			return () => query.removeEventListener("change", changed);
		},
		() => matchMedia(COARSE).matches,
	);

/** Keeps `element` in what a phone's keyboard leaves of the screen. */
function useVisibleHeight(element: { readonly current: HTMLElement | null }): void {
	useEffect(() => {
		const visible = window.visualViewport;
		if (!visible) return;
		const fit = () => {
			element.current?.style.setProperty("--visible", `${visible.height}px`);
			element.current?.style.setProperty("--above", `${visible.offsetTop}px`);
		};
		fit();
		visible.addEventListener("resize", fit);
		visible.addEventListener("scroll", fit);
		return () => {
			visible.removeEventListener("resize", fit);
			visible.removeEventListener("scroll", fit);
		};
	}, [element]);
}
