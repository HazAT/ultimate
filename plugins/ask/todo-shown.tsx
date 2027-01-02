// The tab beside a session's chat in which the reader's own terminals of its to-dos stand, one at a time as in Pi Roam's
// Terminals. It is no part of that one: whoever may read the session looks into those, into these only who pressed Run.
import { arr, checkValue, type SessionId } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	NotAvailable,
	plugin,
	type RouteShape,
	slotOf,
	useHeld,
	useHost,
	useLinks,
	useMessages,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import { useSessionTabs } from "@earendil-works/pi-roam/v1/web/coding";
import type { PaneId } from "@earendil-works/pi-roam/v1/web/layout";
import { type SidePartProps, type SideTabNameProps, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect } from "react";
import styles from "./todo.module.css";
import { KEPT_MS, Todo, TodoId } from "./todo.ts";
import { todoMessages as messages } from "./todo-messages.ts";
import { TodoTerminal, Wanted } from "./todo-terminal.tsx";

const web = plugin("ultimate.ask");

export const TodoTerminals = web.sidePart<TodoId | undefined>("terminals");

/** Those opened in a session on this device: what the tab offers beside the one it shows. */
const Opened = web.pageSlot<readonly TodoId[]>("opened-terminals", {
	initial: [],
	stored: { version: 1, schema: arr(TodoId) },
});

export const terminalRoute: RouteShape<TodoId | undefined> = {
	parse: ([todo, ...inner]) => {
		if (todo === undefined) return { value: undefined, inner: [] };
		return checkValue(TodoId, todo) === undefined ? { value: todo as TodoId, inner } : undefined;
	},
	format: (todo) => (todo === undefined ? [] : [todo]),
};

/** Shows the reader's own terminal of a to-do beside its chat, and opens that chat where it isn't on the page. */
export function useShow(): (place: { readonly session: SessionId; readonly todo: TodoId }) => void {
	const side = useSessionSide();
	const links = useLinks();
	const host = useHost();
	return ({ session, todo }) => {
		slotOf(host, Wanted, todo).set(Date.now());
		if (side !== undefined) return side.open(TodoTerminals, todo);
		const piece = ["~side", TodoTerminals.part, ...terminalRoute.format(todo)];
		links.open({ kind: "workspace", workspace: session }, { kind: "piece", piece });
	};
}

const READ = ["view"] as const;

export function TerminalName({ session, value, onName }: SideTabNameProps<TodoId | undefined>) {
	const hold = useHeld(Todo, value && { session, todo: value }, READ);
	const name = hold.kind === "ready" ? hold.held.data.view.title : undefined;
	useEffect(() => {
		onName(name);
	}, [name, onName]);
	return null;
}

export function TerminalTab({ session, route }: SidePartProps<TodoId | undefined>) {
	const todo = route.value;
	const { t } = useMessages(messages);
	const [opened, setOpened] = usePageSlot(Opened, session);
	const tabs = useSessionTabs();
	useEffect(() => {
		if (todo !== undefined) setOpened((now) => (now.includes(todo) ? now : [...now, todo]));
	}, [todo, setOpened]);
	const drop = (gone: TodoId) => setOpened((now) => now.filter((each) => each !== gone));
	const close = () => {
		const left = opened.filter((each) => each !== todo);
		setOpened(left);
		const next = left.at(-1);
		if (next === undefined) tabs?.close([`side:${TodoTerminals.part}` as PaneId]);
		else route.replace(next);
	};
	if (todo === undefined) return <NotAvailable />;
	return (
		<section className={styles.terminal} data-todo-terminals="">
			<nav aria-label={t("terminals")} className={styles.others}>
				{opened.map((each) => (
					<Choice
						key={each}
						onDrop={() => drop(each)}
						onShow={() => route.go(each)}
						session={session}
						shown={each === todo}
						todo={each}
					/>
				))}
			</nav>
			<Shown key={todo} onClose={close} session={session} todo={todo} />
		</section>
	);
}

/** One of several, while it can still be looked at. */
function Choice(props: {
	readonly session: SessionId;
	readonly todo: TodoId;
	readonly shown: boolean;
	readonly onShow: () => void;
	readonly onDrop: () => void;
}) {
	const { session, todo, shown, onShow, onDrop } = props;
	const hold = useHeld(Todo, { session, todo }, READ);
	const view = hold.kind === "ready" ? hold.held.data.view : undefined;
	const lasts = view?.mine === true && (view.state.kind !== "ran" || shown || Date.now() - view.state.at < KEPT_MS);
	const over = !shown && (hold.kind === "unavailable" || (view !== undefined && !lasts));
	// biome-ignore lint/correctness/useExhaustiveDependencies: once.
	useEffect(() => {
		if (over) onDrop();
	}, [over]);
	if (view === undefined || !lasts) return null;
	return (
		<button aria-pressed={shown} data-todo-choice={todo} onClick={onShow} title={view.title} type="button">
			{view.title}
		</button>
	);
}

function Shown({
	session,
	todo,
	onClose,
}: {
	readonly session: SessionId;
	readonly todo: TodoId;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const hold = useHeld(Todo, { session, todo }, READ);
	if (hold.kind === "loading") return null;
	if (hold.kind === "unavailable") return <NotAvailable />;
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	const { view } = hold.held.data;
	if (view.mine) return <TodoTerminal held={hold.held} onClose={onClose} todo={todo} view={view} />;
	const { state } = view;
	const why =
		state.kind !== "open"
			? t("theirs")
			: state.moved
				? t("moved")
				: state.failed === undefined
					? t("notRun")
					: t("notOpened", state.failed);
	return <p className={styles.none}>{why}</p>;
}
