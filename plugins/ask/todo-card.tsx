// What people are asked to do, in the chat and in the Inbox, all in one frame: how it stands, what and why, the whole
// command, where it runs and what the agent gets of it, before anything runs; then whose terminal it is. Or the whole
// message for another chat, and which one.
import { Collapsible, CopyButton } from "@earendil-works/elanor-react";
import type { JsonObject, SessionId, Static } from "@earendil-works/pi-roam/v1";
import { type RequestFormProps, useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { EntryRendererProps, ItemCall } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useState } from "react";
import { EventCard, type Tone } from "../shared/event-card.tsx";
import { Chevron, Note, Talk } from "../shared/icons.tsx";
import { AwayChat } from "../shared/page-markdown.tsx";
import styles from "./ask.module.css";
import { Time, ToChat } from "./ask-card.tsx";
import { useHandOver } from "./contract.web.ts";
import { Words } from "./question.tsx";
import own from "./todo.module.css";
import {
	KEPT_MS,
	type RunRequest,
	Todo,
	type TodoCommand,
	type TodoEndData,
	type TodoId,
	type TodoState,
	type TodoView,
	WORDS_MAX,
} from "./todo.ts";
import { Hand, Terminal } from "./todo-icons.tsx";
import { type Chat, InChat } from "./todo-message.tsx";
import { todoMessages as messages } from "./todo-messages.ts";
import { useShow } from "./todo-shown.tsx";
import type { HeldTodo } from "./todo-terminal.tsx";

const READ = ["view"] as const;

type Asked = Static<typeof RunRequest.input>;

export const TodoTitle = ({ input: { title } }: { readonly input: Asked }) => title;

export const InboxTodo = ({ request, input }: RequestFormProps<Asked, Record<never, never>>) => (
	<AwayChat value={input.session}>
		<TodoCard away session={input.session} title={input.title} todo={request} />
	</AwayChat>
);

export function CallTodo({ call: { session, args, details } }: { readonly call: ItemCall }) {
	const todo = (details as JsonObject | undefined)?.todo as TodoId | undefined;
	const title = args.kind === "object" && typeof args.value.title === "string" ? args.value.title : "";
	return todo === undefined ? null : <TodoCard session={session} title={title} todo={todo} />;
}

function TodoCard(props: {
	/** Shown away from its chat: with the way there. */
	readonly away?: boolean;
	readonly session: SessionId;
	readonly todo: TodoId;
	/** Its title until it is loaded. */
	readonly title: string;
}) {
	const { away = false, session, todo, title } = props;
	const hold = useHeld(Todo, { session, todo }, READ);
	const show = useShow();
	if (hold.kind !== "ready")
		return (
			<section className={styles.ask} data-ask-away={away ? "" : undefined}>
				<div className={styles.card}>
					<div className={own.told}>
						<p className={own.title}>{title}</p>
					</div>
				</div>
			</section>
		);
	const { view } = hold.held.data;
	const { state } = view;
	const live = state.kind === "open" || state.kind === "starting" || state.kind === "running";
	const body = <Body held={hold.held} onShow={() => show({ session, todo })} todo={todo} view={view} />;
	return (
		<section className={styles.ask} data-ask-away={away ? "" : undefined} data-todo={todo}>
			{live || away ? (
				<div className={styles.card} data-todo-state={state.kind}>
					<div className={styles.head}>
						{view.run !== null ? (
							<Terminal />
						) : view.message !== null ? (
							<Talk />
						) : view.note ? (
							<Note />
						) : (
							<Hand />
						)}
						<State view={view} />
						{"at" in state ? <Time at={state.at} /> : null}
					</div>
					{body}
				</div>
			) : (
				<Folded view={view}>{body}</Folded>
			)}
			{away && view.run?.sees !== "nobody" ? <ToChat session={session} /> : null}
		</section>
	);
}

/** In a chat, a to-do that waits on nobody any more: its head is a line that unfolds the rest. */
function Folded({ view, children }: { readonly view: TodoView; readonly children: ReactNode }) {
	const { state, title } = view;
	const [open, setOpen] = useState(false);
	return (
		<Collapsible.Root className={styles.card} data-todo-state={state.kind} onOpenChange={setOpen} open={open}>
			<Collapsible.Trigger className={styles.closed}>
				<Chevron />
				<State view={view} />
				{open ? null : <span className={styles.first}>{title}</span>}
				{"at" in state ? <Time at={state.at} /> : null}
			</Collapsible.Trigger>
			<Collapsible.Panel>{children}</Collapsible.Panel>
		</Collapsible.Root>
	);
}

/** How it stands, in the colour of that. */
function State({ view: { state, mayEnd, to, note } }: { readonly view: TodoView }) {
	const { t, locale } = useMessages(messages);
	const wordsOf = useWords();
	if (state.kind === "open") {
		const names = new Intl.ListFormat(locale, { type: "disjunction" }).format(to);
		if (note) return <span className={own.news}>{mayEnd ? t("noteForYou") : t("noteFor", names)}</span>;
		return <span className={own.waits}>{mayEnd ? t("forYou") : t("awaiting", names)}</span>;
	}
	return (
		<span className={own.state} data-tone={note ? "neutral" : toneOf(state)}>
			{wordsOf(state, note)}
		</span>
	);
}

/** Says how a to-do stands. */
function useWords() {
	const { t } = useMessages(messages);
	return (state: TodoState, note = false): string => {
		if (note && state.kind === "done") return t("notedBy", state.name);
		if (state.kind === "done" && state.quiet === true) return t("doneQuietlyBy", state.name);
		switch (state.kind) {
			case "open":
				return t("forYou");
			case "starting":
			case "running":
				return t(state.kind, state.name);
			case "ran":
				if (state.stopped) return t("stopped", state.name);
				if (state.exitCode === null) return t("ranUnknown", state.name);
				return state.exitCode === 0 ? t("ranWell", state.name) : t("ranBadly", state.name, state.exitCode);
			case "done":
				return t("doneBy", state.name);
			case "sent":
				return t(state.changed ? "sentChanged" : "sentBy", state.name);
			case "dismissed":
				return t("dismissedBy", state.name);
			default:
				return t(state.kind);
		}
	};
}

function toneOf(state: TodoState): Tone {
	if (state.kind === "done" || state.kind === "sent") return "positive";
	if (state.kind !== "ran") return "neutral";
	if (state.stopped || state.exitCode === null) return "warning";
	return state.exitCode === 0 ? "positive" : "negative";
}

type Parts = {
	readonly held: HeldTodo;
	readonly todo: TodoId;
	readonly view: TodoView;
	readonly onShow: () => void;
};

/** What to do, why, and the keys for it. */
function Body({ held, onShow, todo, view }: Parts) {
	const { t } = useMessages(messages);
	const { message, run, title, why, state } = view;
	const actions = (chat?: Chat) => <Actions chat={chat} held={held} onShow={onShow} todo={todo} view={view} />;
	return (
		<>
			<div className={own.told}>
				<p className={own.title}>{title}</p>
				<Words text={why} />
			</div>
			{"words" in state && state.words !== undefined ? (
				<div className={own.wrote} data-todo-words="">
					<p className={own.wroteBy}>{t("wrote", state.name)}</p>
					<p className={own.wroteWords}>{state.words}</p>
				</div>
			) : null}
			{run === null ? null : (
				<div className={own.command}>
					<div className={own.code}>
						<pre data-todo-command="">{run.command}</pre>
						<CopyButton aria-label={t("copy")} copiedLabel={t("copied")} density="compact" value={run.command} />
					</div>
					<p className={own.where}>{t("on", run.machine, run.folder)}</p>
				</div>
			)}
			{message === null ? null : (
				<div className={own.command}>
					<div className={own.code}>
						<p data-todo-message="">{message.text}</p>
					</div>
				</div>
			)}
			{message === null || message.chat === null ? actions() : <InChat session={message.chat}>{actions}</InChat>}
		</>
	);
}

/** As many cells as the screen may show, until the terminal has measured it. */
const sizeNow = () => ({
	cols: Math.min(120, Math.max(20, Math.floor(innerWidth / 7.5))),
	rows: Math.min(40, Math.max(10, Math.floor(innerHeight / 24))),
});

function Actions({ chat, held, onShow, todo, view }: Parts & { readonly chat: Chat }) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const [failed, setFailed] = useState(false);
	const [words, setWords] = useDraft(todo);
	const handOver = useHandOver();
	const { state, run, message, mayRun, mayEnd, mine } = view;
	const plain = run === null && message === null;
	const act = async (call: "done" | "dismiss", quiet = false) => {
		setFailed(false);
		const said = words.trim() === "" ? {} : { words };
		const { kind } = await action.run((ctx) =>
			call === "done"
				? held.plain.done({ ...(quiet ? { quiet } : {}), ...said }, ctx)
				: held.plain.dismiss(said, ctx),
		);
		if (kind === "failed") setFailed(true);
		else setWords("");
	};
	const start = async ({ machine, folder }: TodoCommand) => {
		setFailed(false);
		const ran = await action.run((ctx) => held.plain.run({ ...sizeNow(), machine, folder }, ctx));
		if (ran.kind === "failed") setFailed(true);
		else if (ran.kind === "done" && ran.value.yours) onShow();
	};
	const lasts = state.kind !== "ran" || Date.now() - state.at < KEPT_MS;
	const why =
		state.kind !== "open"
			? undefined
			: state.moved
				? t("moved")
				: state.failed === undefined
					? undefined
					: t("notOpened", state.failed);
	const acts = mayEnd || (mine && lasts);
	if (run === null && !acts) return <div className={own.end} />;
	return (
		<>
			{mayEnd && !view.note ? (
				<div className={own.words}>
					<div className={styles.box}>
						<textarea
							aria-label={t("wordsLabel")}
							className={own.field}
							data-todo-field=""
							disabled={action.pending}
							maxLength={WORDS_MAX}
							onChange={(event) => setWords(event.target.value)}
							onKeyDown={(event) => {
								// Enter sends the words with Done, as the question card's fields send; Shift+Enter breaks the line.
								if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
								event.preventDefault();
								if (words.trim() !== "" && !action.pending) void act("done");
							}}
							placeholder={t("wordsPlaceholder")}
							rows={1}
							value={words}
						/>
					</div>
				</div>
			) : null}
			<div className={styles.foot}>
				{why === undefined ? null : (
					<p className={styles.failed} role="alert">
						{why}
					</p>
				)}
				{run === null ? null : (
					<p className={own.sees} data-todo-sees={run.sees}>
						{t(run.sees)}
					</p>
				)}
				{mayEnd && run !== null && !mayRun ? <p className={own.sees}>{t("noRight")}</p> : null}
				{mayEnd && message !== null && chat !== undefined ? (
					<p className={own.sees}>{chat === null ? t("noChat") : t("yours", chat.name)}</p>
				) : null}
				<span className={styles.actions}>
					{mayEnd && view.note ? (
						<button
							className={styles.send}
							data-ask-send="answering"
							data-todo-noted=""
							disabled={action.pending}
							onClick={() => void act("done")}
							title={t("notedHint")}
							type="button"
						>
							{t("noted")}
						</button>
					) : null}
					{mayEnd && !view.note ? (
						<button
							className={styles.dismiss}
							data-todo-dismiss=""
							disabled={action.pending}
							onClick={() => void act("dismiss")}
							title={t("dismissHint")}
							type="button"
						>
							{t("dismiss")}
						</button>
					) : null}
					{mayEnd && !view.note ? (
						<button
							className={styles.dismiss}
							data-todo-quiet=""
							disabled={action.pending}
							onClick={() => void act("done", true)}
							title={t("quietHint")}
							type="button"
						>
							{t("doneQuietly")}
						</button>
					) : null}
					{mayEnd && !plain ? (
						<button
							className={styles.dismiss}
							data-todo-done=""
							disabled={action.pending}
							onClick={() => void act("done")}
							type="button"
						>
							{t(run === null ? "done" : "alreadyDone")}
						</button>
					) : null}
					{run !== null && mayRun ? (
						<button
							className={styles.send}
							data-ask-send="answering"
							data-todo-run=""
							disabled={action.pending}
							onClick={() => void start(run)}
							title={t("runHint")}
							type="button"
						>
							<span className={own.run}>
								<Terminal />
								{t("run")}
							</span>
						</button>
					) : null}
					{mayEnd && message?.chat && chat ? (
						<button
							className={styles.send}
							data-ask-send="answering"
							data-todo-hand-over=""
							onClick={() => handOver({ session: message.chat!, text: message.text })}
							title={t("handOverHint")}
							type="button"
						>
							<span className={own.run}>
								<Talk />
								{t("handOver")}
							</span>
						</button>
					) : null}
					{mayEnd && plain && !view.note ? (
						<button
							className={styles.send}
							data-ask-send="answering"
							data-todo-done=""
							disabled={action.pending}
							onClick={() => void act("done")}
							type="button"
						>
							{t("done")}
						</button>
					) : null}
					{mine && lasts ? (
						<button
							className={styles.send}
							data-ask-send="answering"
							data-todo-show=""
							onClick={onShow}
							type="button"
						>
							{t("show")}
						</button>
					) : null}
				</span>
				{mayEnd ? (
					<p className={own.tells} data-todo-tells="">
						{t(view.note ? "notedTells" : "tells")}
					</p>
				) : null}
				{failed ? (
					<p className={styles.failed} role="alert">
						{t("failed")}
					</p>
				) : null}
			</div>
		</>
	);
}

/** What somebody typed for the agent on this device, kept until it is sent, also across a reload. */
function useDraft(todo: TodoId): readonly [string, (words: string) => void] {
	const key = `ultimate.ask.todo-words:${todo}`;
	const [words, set] = useState(() => localStorage.getItem(key) ?? "");
	const change = (next: string) => {
		set(next);
		if (next === "") localStorage.removeItem(key);
		else localStorage.setItem(key, next);
	};
	return [words, change] as const;
}

/** Under its card, how it ended: with what the agent got of the output. */
export function TodoEnd({ entry }: EntryRendererProps<TodoEndData>) {
	const { t } = useMessages(messages);
	const wordsOf = useWords();
	const { title, state, output = "" } = entry.data;
	return (
		<EventCard
			data={{ "data-todo-end": state.kind }}
			output={{ label: t("terminal"), text: output }}
			state={wordsOf(state)}
			title={title}
			tone={toneOf(state)}
		/>
	);
}
