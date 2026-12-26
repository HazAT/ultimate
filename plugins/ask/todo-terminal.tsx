// The terminal somebody opened from a card, in its tab (`todo-shown.tsx`). Only they see it. Closing the tab leaves the
// command running, and it shows again from the card.
import { BACKGROUND_CONTEXT, isChordError, withAbortSignal } from "@earendil-works/pi-roam/v1";
import {
	CommandScope,
	type Held,
	plugin,
	slotOf,
	useCommandTakes,
	useHost,
	useMessages,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import { usePaneShown } from "@earendil-works/pi-roam/v1/web/layout";
import {
	type FormEvent,
	type PointerEvent,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { Elapsed } from "../shared/elapsed.tsx";
import styles from "./todo.module.css";
import type { Todo, TodoId, TodoView } from "./todo.ts";
import { Conceal, Enter, Reveal } from "./todo-icons.tsx";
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

/**
 * When a terminal was to have the focus: as somebody opened it, and as it went with it. Pi Roam draws the page anew when
 * plugins are loaded, and what is typed next would go elsewhere.
 */
export const Wanted = plugin("ultimate.ask").pageSlot<number>("focused-terminal", { initial: 0 });
/** For how long that counts, in ms. */
const AT_ONCE = 3_000;

export function TodoTerminal(props: {
	readonly held: HeldTodo;
	readonly todo: TodoId;
	readonly view: TodoView;
	/** Once it has ended. */
	readonly onClose: () => void;
}) {
	const { todo, view, onClose } = props;
	const { t } = useMessages(messages);
	const touch = useTouch();
	const place = useRef<HTMLDivElement>(null);
	const screen = useRef<Screen>(undefined);
	const send = useRef<(keys: string) => void>(() => {});
	const held = useRef(props.held);
	held.current = props.held;
	const [link, setLink] = useState<string>();
	const [stands, setStands] = useState<"connecting" | "here" | "away" | "gone">("connecting");
	const [sure, setSure] = useState(false);
	const { state } = view;

	const wanted = slotOf(useHost(), Wanted, todo);
	const [wantedAt] = usePageSlot(Wanted, todo);
	const takes = useCommandTakes();
	const taken = useRef(takes);
	taken.current = takes;
	// Out of sight it can't be measured, so it starts when it is first shown.
	const shows = usePaneShown();
	const [started, setStarted] = useState(shows);
	if (shows && !started) setStarted(true);
	useLayoutEffect(() => {
		const host = place.current!;
		return () => void wanted.set(host.contains(document.activeElement) ? Date.now() : 0);
	}, [wanted]);
	useEffect(() => {
		if (!touch && Date.now() - wantedAt < AT_ONCE) screen.current?.focus();
	}, [touch, wantedAt]);
	useEffect(() => {
		if (!started) return;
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
				if (command && ((event.key === "c" && shown.hasSelection()) || event.key === "v")) return false;
				return !taken.current(event);
			});
			if (!touch) {
				if (Date.now() - wanted.read() < AT_ONCE) shown.focus();
				// Opened, or its tab pressed: the focus goes to what stands around it.
				const around = host.closest<HTMLElement>("[tabindex]");
				const take = () => document.activeElement === around && shown.focus();
				around?.addEventListener("focus", take, { signal });
				take();
			}
			let size = "";
			let from = 0;
			// A read may wait long for something new: a new size ends it, so that the program there hears of it at once.
			let round = new AbortController();
			shown.onResize(() => round.abort());
			while (!signal.aborted) {
				round = new AbortController();
				const resized = round.signal;
				const { cols, rows } = shown;
				try {
					if (size !== `${cols}x${rows}`) {
						await held.current.plain.resize({ cols, rows }, ctx);
						size = `${cols}x${rows}`;
						// It answers, though it may show nothing new for long.
						setStands("here");
					}
					const either = withAbortSignal(AbortSignal.any([signal, resized]), ctx);
					const read = await held.current.plain.read({ from }, either);
					if (read.from > from) shown.reset();
					from = read.from + read.bytes.length;
					if (read.bytes.length > 0) shown.write(read.bytes, () => signal.aborted || setLink(linkIn(shown)));
					if (read.ended) return;
				} catch (error) {
					if (signal.aborted) return;
					if (resized.aborted) continue;
					if (isChordError(error, "forbidden") || isChordError(error, "invalid")) return setStands("gone");
					size = "";
					setStands((now) => (now === "connecting" ? now : "away"));
					await new Promise((next) => setTimeout(next, AGAIN));
				}
			}
		};
		run().catch(() => signal.aborted || setStands("gone"));
		return () => end.abort();
	}, [touch, started, wanted]);

	const ended = state.kind === "ran";
	const how = ended
		? state.stopped || state.exitCode === null
			? t("endedOther")
			: state.exitCode === 0
				? t("endedWell")
				: t("endedBadly", state.exitCode)
		: t(stands === "here" ? "runs" : stands);
	const said = [
		how,
		...(ended && view.run?.sees !== "nobody" ? [t("agentKnows")] : []),
		// Looked at too late.
		...(ended && stands === "gone" ? [t("gone")] : []),
	].join(" ");
	return (
		<CommandScope keeps="control-keys">
			<div className={styles.screen}>
				<div className={styles.place} data-todo-terminal={state.kind} ref={place} />
			</div>
			{link === undefined ? null : (
				<a className={styles.link} data-todo-link="" href={link} rel="noreferrer" target="_blank">
					<span>{t("link")}</span>
					<span className={styles.address}>{link}</span>
				</a>
			)}
			<footer className={styles.said} data-bad={ended && state.exitCode !== 0 ? "" : undefined}>
				<span aria-live="polite">{said}</span>
				{ended ? (
					<button data-todo-close="" onClick={onClose} type="button">
						{t("close")}
					</button>
				) : (
					<>
						{state.kind === "running" ? <Elapsed className={styles.took} since={state.at} /> : null}
						<button
							data-sure={sure ? "" : undefined}
							data-todo-stop=""
							disabled={state.kind !== "running"}
							onBlur={() => setSure(false)}
							onClick={() => {
								setSure(!sure);
								if (sure) void props.held.plain.stop({}, BACKGROUND_CONTEXT).catch(() => setStands("away"));
							}}
							type="button"
						>
							{sure ? t("stopSure") : t("stop")}
						</button>
					</>
				)}
			</footer>
			{touch && !ended ? (
				<Typing
					arrow={(letter) =>
						send.current(`\x1b${screen.current?.modes.applicationCursorKeysMode ? "O" : "["}${letter}`)
					}
					send={(keys) => send.current(keys)}
				/>
			) : null}
		</CommandScope>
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
