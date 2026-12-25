// Which terminal is over the page. It belongs to the page, not to its card: the Inbox moves on to the next request the
// moment a command has ended, and people want to see how it did.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { plugin, useHeld, usePageSlot, useSheet } from "@earendil-works/pi-roam/v1/web";
import { useEffect } from "react";
import { Todo, type TodoId } from "./todo.ts";
import { TodoTerminal } from "./todo-terminal.tsx";

type Place = { readonly session: SessionId; readonly todo: TodoId };

const Shown = plugin("ultimate.ask").pageSlot<Place | null>("terminal", { initial: null });

/** Shows the reader's own terminal of a to-do. */
export function useShow(): (place: Place) => void {
	const [, set] = usePageSlot(Shown);
	return set;
}

export function ShownTerminal() {
	const [place, set] = usePageSlot(Shown);
	return place === null ? null : <Held key={place.todo} onHide={() => set(null)} place={place} />;
}

const READ = ["view"] as const;
const SHEET = "terminal";

function Held({ place, onHide }: { readonly place: Place; readonly onHide: () => void }) {
	const hold = useHeld(Todo, place, READ);
	const { open, close } = useSheet();
	// biome-ignore lint/correctness/useExhaustiveDependencies: opened once.
	useEffect(() => {
		let gone = false;
		const show = () => {
			const at = location.href;
			// Back hides it; a page that went elsewhere under it doesn't.
			const ended = () => {
				if (!gone) location.href === at ? onHide() : show();
			};
			open(SHEET, { ended });
		};
		show();
		return () => {
			gone = true;
		};
	}, []);
	if (hold.kind !== "ready") return null;
	const { view } = hold.held.data;
	return view.mine ? <TodoTerminal held={hold.held} onHide={close} view={view} /> : null;
}
