// What somebody picked and typed on a card and hasn't sent. Every key is kept in this browser at once, and with the server
// as soon as it can be, for their other devices. Of the two, the words typed last count.
import { nullable } from "@earendil-works/pi-roam/v1";
import { type Held, plugin, slotOf, useAction, useHost, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useRef } from "react";
import type { Focused } from "../shared/keep-focus.ts";
import { cardOf } from "./card-state.ts";
import { type Ask, type AskId, type AskView, Draft } from "./contract.ts";
import { useFiles } from "./files.ts";

export type HeldAsk = Held<typeof Ask, readonly ["view", "mine"]>;

/** By question; `evict: "last"`: the person's own words. */
const Drafts = plugin("ultimate.ask").pageSlot<Draft | null>("draft", {
	initial: null,
	stored: { version: 1, schema: nullable(Draft), evict: "last" },
});

/** Where the reader was writing on a card. */
export const Writing = plugin("ultimate.ask").pageSlot<Focused>("writing", { initial: null });

const at = (draft: Draft | null) => draft?.at ?? 0;
const later = (here: Draft | null, stored: Draft | null) => (here !== null && at(here) >= at(stored) ? here : stored);

/** The card's draft and its changes. */
export function useDraft(ask: AskId, held: HeldAsk, { questions }: AskView) {
	const handle = slotOf(useHost(), Drafts, ask);
	const [here] = usePageSlot(Drafts, ask);
	const stored = held.data.mine?.draft ?? null;
	const server = useRef(stored);
	server.current = stored;
	const busy = useRef(false);
	/** Set while the answer itself takes the draft along. */
	const sent = useRef(false);
	const { overlap } = useAction(held);
	const latest = () => cardOf(questions, later(handle.read(), server.current));
	useEffect(() => {
		if (busy.current || sent.current || at(here) <= at(stored)) return;
		const keep = async () => {
			busy.current = true;
			// One at a time and only the newest: a word typed meanwhile goes with the next.
			for (
				let kept = 0, next = handle.read();
				next !== null && at(next) > kept && !sent.current;
				next = handle.read()
			) {
				kept = at(next);
				const draft = next;
				await overlap((ctx) => held.plain.keep({ draft }, ctx));
			}
			busy.current = false;
		};
		void keep();
	}, [here, stored, handle, held, overlap]);
	const change = (edit: (now: Draft) => Draft) => {
		const now = latest();
		sent.current = false;
		// Later than what it was made from, whatever this device's clock says.
		handle.set({ ...edit(now), at: Math.max(Date.now(), at(now) + 1) });
	};
	const forget = () => {
		sent.current = true;
	};
	return { draft: cardOf(questions, later(here, stored)), latest, change, forget };
}

/** The words the reader typed on question `ask` and hasn't sent; empty: none. `discard` drops them everywhere. */
export function useUnsent(ask: AskId, held: HeldAsk, { questions }: AskView) {
	const handle = slotOf(useHost(), Drafts, ask);
	const [here] = usePageSlot(Drafts, ask);
	const { overlap } = useAction(held);
	const draft = later(here, held.data.mine?.draft ?? null);
	const { drop } = useFiles(ask);
	const typed = [...(draft?.picks ?? []).map((pick) => pick?.text ?? ""), draft?.note ?? ""];
	return {
		words: typed.filter((text) => text.trim() !== "").join("\n\n"),
		discard: () => {
			const now = Math.max(Date.now(), at(draft) + 1);
			drop();
			handle.set({ picks: questions.map(() => null), note: "", current: 0, at: now });
			void overlap((ctx) => held.plain.discard({ at: now }, ctx));
		},
		/** Their answer took them along. */
		clear: useCallback(() => {
			drop();
			handle.remove();
		}, [drop, handle]),
	};
}
