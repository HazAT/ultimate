// What people are asked to do, in the chat and in the Inbox: the whole command, where it runs and what the agent gets of
// it, before anything runs; then how it stands, and whose terminal it is.
import { Collapsible, CopyButton } from "@earendil-works/elanor-react";
import type { JsonObject, SessionId, Static } from "@earendil-works/pi-roam/v1";
import { type RequestFormProps, useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { EntryRendererProps, ItemCall } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useState } from "react";
import { EventCard, type Tone } from "../shared/event-card.tsx";
import styles from "./ask.module.css";
import { Said, Time, ToChat } from "./ask-card.tsx";
import { Chevron } from "./icons.tsx";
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
} from "./todo.ts";
import { Hand, Terminal } from "./todo-icons.tsx";
import { todoMessages as messages } from "./todo-messages.ts";
import { useShow } from "./todo-shown.tsx";
import type { HeldTodo } from "./todo-terminal.tsx";

const READ = ["view"] as const;

type Asked = Static<typeof RunRequest.input>;

export const TodoTitle = ({ input: { title } }: { readonly input: Asked }) => title;

export const InboxTodo = ({ request, input }: RequestFormProps<Asked, Record<never, never>>) => (
	<TodoCard away session={input.session} title={input.title} todo={request} />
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
	if (hold.kind !== "ready") return <Said text={title} />;
	const { view } = hold.held.data;
	const { state } = view;
	const body = (
		<>
			<Said text={view.why} />
			<div className={styles.card} data-todo-state={state.kind}>
				<Body held={hold.held} onShow={() => show({ session, todo })} view={view} />
			</div>
			{away ? <ToChat session={session} /> : null}
		</>
	);
	const live = state.kind === "open" || state.kind === "starting" || state.kind === "running";
	return (
		<section className={styles.ask} data-ask-away={away ? "" : undefined} data-todo={todo}>
			{live ? (
				<>
					<p className={own.title}>{view.title}</p>
					{body}
				</>
			) : (
				<Folded opened={away} view={view}>
					{body}
				</Folded>
			)}
		</section>
	);
}

/** A to-do that waits on nobody any more, in a line. */
function Folded(props: { readonly view: TodoView; readonly opened: boolean; readonly children: ReactNode }) {
	const { view, opened, children } = props;
	const [open, setOpen] = useState(opened);
	return (
		<Collapsible.Root onOpenChange={setOpen} open={open}>
			<Collapsible.Trigger className={styles.closed}>
				<Chevron />
				<State state={view.state} />
				<span className={styles.first}>{view.title}</span>
			</Collapsible.Trigger>
			<Collapsible.Panel className={styles.unfolded}>{children}</Collapsible.Panel>
		</Collapsible.Root>
	);
}

/** How it stands, in the colour of that. */
function State({ state }: { readonly state: TodoState }) {
	const wordsOf = useWords();
	return (
		<span className={own.state} data-tone={toneOf(state)}>
			{wordsOf(state)}
		</span>
	);
}

/** Says how a to-do stands. */
function useWords() {
	const { t } = useMessages(messages);
	return (state: TodoState): string => {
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
			case "dismissed":
				return t("dismissedBy", state.name);
			default:
				return t(state.kind);
		}
	};
}

function toneOf(state: TodoState): Tone {
	if (state.kind === "done") return "positive";
	if (state.kind !== "ran") return "neutral";
	if (state.stopped || state.exitCode === null) return "warning";
	return state.exitCode === 0 ? "positive" : "negative";
}

type Parts = { readonly held: HeldTodo; readonly view: TodoView; readonly onShow: () => void };

function Body({ held, onShow, view }: Parts) {
	const { t, locale } = useMessages(messages);
	const { state, run, to } = view;
	const names = new Intl.ListFormat(locale, { type: "disjunction" }).format(to);
	return (
		<div>
			<div className={styles.head}>
				{run === null ? <Hand /> : <Terminal />}
				{state.kind === "open" ? (
					<span className={own.waits}>{view.mayEnd ? t("forYou") : t("awaiting", names)}</span>
				) : (
					<State state={state} />
				)}
				{"at" in state ? <Time at={state.at} /> : null}
			</div>
			{run === null ? null : (
				<div className={own.command}>
					<div className={own.code}>
						<pre data-todo-command="">{run.command}</pre>
						<CopyButton aria-label={t("copy")} copiedLabel={t("copied")} density="compact" value={run.command} />
					</div>
					<p className={own.where}>{t("on", run.machine, run.folder)}</p>
				</div>
			)}
			<Actions held={held} onShow={onShow} view={view} />
		</div>
	);
}

/** As many cells as the screen may show, until the terminal has measured it. */
const sizeNow = () => ({
	cols: Math.min(120, Math.max(20, Math.floor(innerWidth / 7.5))),
	rows: Math.min(40, Math.max(10, Math.floor(innerHeight / 24))),
});

function Actions({ held, onShow, view }: Parts) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const [failed, setFailed] = useState(false);
	const { state, run, mayRun, mayEnd, mine } = view;
	const act = async (call: "done" | "dismiss") => {
		setFailed(false);
		const { kind } = await action.run((ctx) => held.plain[call]({}, ctx));
		if (kind === "failed") setFailed(true);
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
			<span className={styles.actions}>
				{mayEnd ? (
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
				{mayEnd && run !== null ? (
					<button
						className={styles.dismiss}
						data-todo-done=""
						disabled={action.pending}
						onClick={() => void act("done")}
						type="button"
					>
						{t("alreadyDone")}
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
				{mayEnd && run === null ? (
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
			{failed ? (
				<p className={styles.failed} role="alert">
					{t("failed")}
				</p>
			) : null}
		</div>
	);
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
