// What a helper was started with, read from its first message; nothing is stored, and what can't be read is left out.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { type ConversationKey, inputAuthor, saidParts } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { type EntryRecord, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { told } from "./told.ts";

export type Task = {
	readonly role: string | undefined;
	readonly task: string;
	readonly at: number;
	/** The message it stands in. */
	readonly entry: EntryRecord["id"];
};

const tasks = new Map<string, Task | null>();
const NOTHING = [] as const;
type Of = { readonly session: SessionId; readonly conversation: ConversationKey };
type Query = {
	readonly minEntry?: EntryRecord["id"];
	readonly order: "ascending" | "descending";
	readonly limit: number;
};

/** What `find` makes of the entries `query` answers, kept in `known` by `key`; `undefined` until then, and without a key. */
export function useFound<T>(
	{ session, conversation }: Of,
	known: Map<string, T>,
	key: string | undefined,
	query: Query,
	find: (entries: readonly EntryRecord[]) => T,
): T | undefined {
	const missing = key !== undefined && !known.has(key);
	const hold = useHeld(AgentConversation, missing ? { session, conversation } : undefined, NOTHING);
	const read = hold.kind === "ready" ? hold.held.can.read : undefined;
	const { overlap } = useAction(read);
	const [, drawn] = useState(0);
	// biome-ignore lint/correctness/useExhaustiveDependencies: `query` and `find` are the caller's constants for a key.
	useEffect(() => {
		if (read === undefined || key === undefined || known.has(key)) return;
		let shown = true;
		void overlap((ctx) => read.entries(query, ctx)).then((answer) => {
			if (answer.kind !== "done") return;
			// Durable's entries, as the transcript's own.
			known.set(key, find(answer.value.items as EntryRecord[]));
			if (shown) drawn((count) => count + 1);
		});
		return () => {
			shown = false;
		};
	}, [read, overlap, known, key]);
	return key === undefined ? undefined : known.get(key);
}

export const wordsOf = (parts: readonly { readonly type: string; readonly text?: string }[]) =>
	parts.map(({ text }) => text ?? "").join("");

function taskOf(entries: readonly EntryRecord[]): Task | null {
	const first = entries.find((entry) => inputAuthor(entry) !== undefined);
	const message = first?.model?.[0];
	if (first === undefined || message?.role !== "user" || typeof message.content === "string") return null;
	return { ...told(wordsOf(saidParts(message.content, first)).trim()), at: message.timestamp, entry: first.id };
}

/** What `of` was started with; `null` where it can't be told. */
export function useTask(of: Of): Task | null | undefined {
	// Its own entries come after it: a fork's history begins with its starter's.
	const from = Number(of.conversation) as EntryRecord["id"];
	return useFound(
		of,
		tasks,
		`${of.session}/${of.conversation}`,
		{ minEntry: from, order: "ascending", limit: 3 },
		taskOf,
	);
}
