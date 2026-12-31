// The answer card: one question open at a time, a note, and Send, which can be taken back for a moment.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { useAction, useMessages, useNarrowViewport } from "@earendil-works/pi-roam/v1/web";
import { type KeyboardEvent as FieldEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useKeepFocus } from "../shared/keep-focus.ts";
import styles from "./ask.module.css";
import { choiceForKey, choicesOf, fieldsIn, keyOf, labelsOf, pressed, replyOf, withPick } from "./card-state.ts";
import { type AskId, type AskView, UNDO_MS } from "./contract.ts";
import { type HeldAsk, useDraft, Writing } from "./draft.ts";
import { caretAt, Field, type FieldActions, FieldPlace } from "./field.tsx";
import { useFiles } from "./files.ts";
import { Asking } from "./icons.tsx";
import { type OnKey, useCardKeys } from "./keys.ts";
import { messages } from "./messages.ts";
import { QuestionItem } from "./question.tsx";
import { type Phase, SendButton } from "./send-button.tsx";
import { Attachers, FileNotices } from "./uploads.tsx";

/** How long a choice shows before the next question opens, in ms. */
const LANDS_MS = 320;

/** Where the answer is on its way: what the server says, and before it says so, what was pressed. */
function useSending(held: HeldAsk) {
	const [press, setPress] = useState<
		{ readonly kind: "undo"; readonly sendsAt: number } | { readonly kind: "sending" }
	>();
	const server = held.data.mine?.sendsAt ?? null;
	const had = useRef(server);
	useEffect(() => {
		// Taken back on another device, or it could not be sent.
		if (had.current !== null && server === null) setPress(undefined);
		had.current = server;
	}, [server]);
	// This device's clock may be another one: never more than the whole time.
	const sendsAt = press?.kind === "undo" ? press.sendsAt : Math.min(server ?? 0, Date.now() + UNDO_MS);
	const waits = press?.kind !== "sending" && sendsAt > 0;
	const [over, setOver] = useState(0);
	useEffect(() => {
		if (!waits) return;
		const timer = setTimeout(() => setOver(sendsAt), Math.max(0, sendsAt - Date.now()));
		return () => clearTimeout(timer);
	}, [waits, sendsAt]);
	const phase: Phase =
		press?.kind === "sending" || (waits && over === sendsAt) ? "sending" : waits ? "undo" : "answering";
	return { phase, sendsAt, setPress };
}

export function AnswerCard({
	session,
	ask,
	held,
	view,
}: {
	readonly session: SessionId;
	readonly ask: AskId;
	readonly held: HeldAsk;
	readonly view: AskView;
}) {
	const { questions, state, conversation } = view;
	const { t } = useMessages(messages);
	const phone = useNarrowViewport();
	const [root, setRoot] = useState<HTMLDivElement | null>(null);
	const { draft, latest, change, forget } = useDraft(ask, held, view);
	useKeepFocus(Writing, ask, root);
	const { phase: sending, sendsAt, setPress } = useSending(held);
	const files = useFiles(ask);
	const waits = files.waits();
	const phase: Phase =
		sending !== "answering" || waits === undefined ? sending : waits.sending ? "sending" : "uploading";
	const place = useMemo(
		() => ({ ask, where: { workspace: session, session, conversation } }),
		[ask, session, conversation],
	);
	const action = useAction(held);
	const [failed, setFailed] = useState(false);
	const note = useRef<FieldActions>(null);
	const advance = useRef<ReturnType<typeof setTimeout>>(undefined);
	const call = useRef<Promise<unknown>>(undefined);
	useEffect(() => () => clearTimeout(advance.current), []);

	const current = Math.min(draft.current, questions.length - 1);
	const shown = questions[current]!;
	const locked = phase !== "answering";
	const last = current === questions.length - 1;
	const answers = replyOf(questions, draft).answers.length;
	const used = fieldsIn(questions, draft);
	const uploading = files.busy(used);
	/** Never without a file that is meant to go along: its notice says why. */
	const lost = files.failed(used).length > 0;
	const empty = answers === 0 && draft.note.trim() === "" && !uploading;
	const label =
		answers === 0 && draft.note.trim() !== ""
			? t("sendNote")
			: answers > 0 && answers < questions.length
				? t("sendSome", answers, questions.length)
				: t("send");

	const go = (index: number) => {
		clearTimeout(advance.current);
		const next = Math.min(questions.length - 1, Math.max(0, index));
		change((now) => ({ ...now, current: next }));
		if (questions[next]!.kind === "text")
			requestAnimationFrame(() =>
				root
					?.querySelector<HTMLElement>(`[data-ask-question="${next}"] [data-ask-field]`)
					?.focus({ preventScroll: true }),
			);
	};
	const choose = (index: number, choice: number, pointed: boolean) => {
		const question = questions[index]!;
		change((now) => ({ ...withPick(now, index, (pick) => pressed(question, pick, choice)), current: index }));
		clearTimeout(advance.current);
		const goesOn = question.kind !== "multi" && pointed && !choicesOf(question)[choice]?.custom;
		if (goesOn && index < questions.length - 1) advance.current = setTimeout(() => go(index + 1), LANDS_MS);
	};
	const send = async (now = false) => {
		const reply = replyOf(questions, latest());
		if (phase === "sending" || phase === "uploading" || lost) return;
		if (uploading) {
			clearTimeout(advance.current);
			setFailed(false);
			files.wait({ session, now, draft: latest() });
			return;
		}
		if (reply.answers.length === 0 && reply.note === undefined) return;
		clearTimeout(advance.current);
		// What is typed goes with the answer itself.
		forget();
		files.wait(undefined);
		setFailed(false);
		setPress(now ? { kind: "sending" } : { kind: "undo", sendsAt: Date.now() + UNDO_MS });
		const sent = action.overlap((ctx) => held.plain.send({ reply, draft: latest(), now }, ctx));
		call.current = sent;
		if ((await sent).kind === "done") return;
		setPress(undefined);
		setFailed(true);
	};
	const undo = async () => {
		if (phase === "uploading") return files.wait(undefined);
		if (phase !== "undo") return;
		setPress(undefined);
		// It can only take back what has arrived.
		await call.current;
		const undone = await action.overlap((ctx) => held.plain.undo({}, ctx));
		if (undone.kind !== "done") setFailed(true);
	};
	const enter = () => {
		if (phase === "undo") void send(true);
		else if (!locked) last ? void send() : go(current + 1);
	};
	const fieldKey = (event: FieldEvent<HTMLDivElement>) => {
		const field = event.currentTarget;
		const down = event.key === "ArrowDown" && caretAt(field, true);
		if (event.key === "Enter" && !event.shiftKey) enter();
		else if (event.key === "Escape") field.blur();
		else if (down || (event.key === "ArrowUp" && caretAt(field, false))) {
			field.blur();
			go(current + (down ? 1 : -1));
		} else return;
		event.preventDefault();
	};
	const noteKey = (event: FieldEvent<HTMLDivElement>) => {
		// Enter sends from here as from the card's other fields; Shift+Enter breaks the line.
		if (event.key === "Enter" && !event.shiftKey) void send();
		else if (event.key === "Escape") event.currentTarget.blur();
		else return;
		event.preventDefault();
	};
	const onKey: OnKey = (key, event, typing) => {
		if (phase === "undo") {
			if (key === "Escape" || (!typing && key === "u")) void undo();
			else if (!typing && key === "Enter") {
				// The Enter that sent it may still be held down.
				if (!event.repeat) void send(true);
			} else return false;
			return true;
		}
		if (phase === "uploading" && (key === "Escape" || (!typing && key === "u"))) {
			void undo();
			return true;
		}
		if (locked || typing) return false;
		const choice = event.shiftKey ? undefined : choiceForKey(shown, key);
		if (choice !== undefined) choose(current, choice, false);
		else if (key === "Enter") event.shiftKey ? void send(true) : enter();
		else if (key === "ArrowDown") go(current + 1);
		else if (key === "ArrowUp") go(current - 1);
		// Shift: "/" on many keyboards, the German one among them.
		else if (key === "/") note.current?.focus();
		else if (key === "Escape" && (labelsOf(shown, draft.picks[current]).length > 0 || files.holds(String(current)))) {
			clearTimeout(advance.current);
			files.clear(String(current));
			change((now) => withPick(now, current, () => ({ chosen: [] })));
		} else return false;
		return true;
	};
	const hints = useCardKeys(ask, root, view.mayAnswer && !phone, onKey);
	const keys = [0, 1].flatMap((at) => keyOf(shown, at) ?? []);
	// A card that comes while nobody types gives its text question the focus, so that words typed or dictated next, and
	// the Enter after them, are its answer. Not from a message box that holds words, nor on a phone, where the focus
	// would raise the keyboard.
	// biome-ignore lint/correctness/useExhaustiveDependencies: once, as the card becomes the one that takes the keys.
	useEffect(() => {
		if (!hints || shown.kind !== "text") return;
		const focused = document.activeElement;
		const waiting = focused === null || focused === document.body;
		// Elanor's field says `data-empty` while it holds nothing.
		if (!waiting && !focused.matches("[data-composer] [data-empty]")) return;
		root
			?.querySelector<HTMLElement>(`[data-ask-question="${current}"] [data-ask-field]`)
			?.focus({ preventScroll: true });
	}, [hints]);
	const card = (
		<div data-ask-card={ask} data-ask-keys={hints ? "" : undefined} ref={setRoot}>
			<Attachers ask={ask} conversation={conversation} session={session} />
			<div className={styles.head}>
				<Asking />
				<span>{t("questions", questions.length)}</span>
				{state.kind === "open" ? <span className={styles.waits}>{t("awaitingYou")}</span> : null}
			</div>
			<div className={styles.questions}>
				{questions.map((question, index) => (
					<div data-ask-question={index} key={question.text}>
						<QuestionItem
							current={index === current}
							disabled={locked}
							hints={hints}
							index={index}
							onChoose={(choice) => choose(index, choice, true)}
							onDone={enter}
							onFieldKey={fieldKey}
							onOpen={() => go(index)}
							onText={({ text, mentions }) =>
								change((now) => withPick(now, index, (pick) => ({ ...pick, text, mentions })))
							}
							pick={draft.picks[index]}
							question={question}
						/>
					</div>
				))}
			</div>
			<div className={styles.note}>
				<Field
					actions={note}
					disabled={locked}
					label={t("noteLabel")}
					name="note"
					onChange={({ text, mentions }) => change((now) => ({ ...now, note: text, noteMentions: mentions }))}
					onKeyDown={noteKey}
					placeholder={t("addNote")}
					said={{ text: draft.note, mentions: draft.noteMentions }}
				/>
			</div>
			<div className={styles.foot}>
				{hints ? (
					<span aria-hidden="true" className={styles.keys}>
						{phase === "uploading" ? (
							<Hint keys={["esc"]}>{t("keyUndo")}</Hint>
						) : phase === "undo" ? (
							<>
								<Hint keys={["esc"]}>{t("keyUndo")}</Hint>
								<Hint keys={["↵"]}>{t("keySendNow")}</Hint>
							</>
						) : phase === "answering" ? (
							<>
								{keys.length > 0 ? <Hint keys={keys}>{t("keyChoose")}</Hint> : null}
								{questions.length > 1 ? <Hint keys={["↑", "↓"]}>{t("keyMove")}</Hint> : null}
								<Hint keys={["↵"]}>{last ? t("keySend") : t("keyNext")}</Hint>
								<Hint keys={["/"]}>{t("keyNote")}</Hint>
								{labelsOf(shown, draft.picks[current]).length > 0 ? (
									<Hint keys={["esc"]}>{t("keyClear")}</Hint>
								) : null}
							</>
						) : null}
					</span>
				) : null}
				<span className={styles.actions}>
					{state.kind === "open" ? (
						<button
							className={styles.dismiss}
							data-ask-dismiss=""
							disabled={locked || action.pending}
							onClick={async () => {
								setFailed(false);
								forget();
								const done = await action.run((ctx) => held.plain.dismiss({}, ctx));
								if (done.kind === "failed") setFailed(true);
								else files.drop();
							}}
							title={t("dismissHint")}
							type="button"
						>
							{t("dismiss")}
						</button>
					) : null}
					<SendButton
						disabled={!locked && (empty || lost)}
						label={label}
						onSend={() => void send()}
						onSendNow={() => void send(true)}
						onUndo={() => void undo()}
						phase={phase}
						sendsAt={sendsAt}
					/>
				</span>
				<FileNotices ask={ask} used={used} />
				{failed || files.unsent() ? (
					<p className={styles.failed} role="alert">
						{t("failed")}
					</p>
				) : null}
			</div>
		</div>
	);
	return <FieldPlace value={place}>{card}</FieldPlace>;
}

const Hint = ({ keys, children }: { readonly keys: readonly string[]; readonly children: ReactNode }) => (
	<span className={styles.hint}>
		{keys.map((key) => (
			<kbd key={key}>{key}</kbd>
		))}{" "}
		{children}
	</span>
);
