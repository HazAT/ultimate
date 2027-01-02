// What a conversation other than the one a chat shows is doing now, as the run its line is drawn from (`run-line.tsx`): from Pi
// Roam's feed of that conversation, which only who may read it gets. Followed while somebody asks for it and no longer.
import { type JsonObject, type SessionId, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import {
	type Action,
	type AssistantMessage,
	ConversationTranscript,
	type ConversationView,
	type EntryRecord,
	type Held,
	type LiveState,
	type TranscriptItem,
	useAction,
	useHeld,
} from "@earendil-works/pi-roam/v1/web";
import type { ToolCall } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useEffectEvent, useSyncExternalStore } from "react";
import type { Run, RunStep } from "./run-line-part.ts";

/** `counted`: all its steps are here. Until then a number would say too little. */
type LiveRun = Run & { readonly counted: boolean };

type Feed = NonNullable<Held<typeof AgentConversation>["can"]["read"]>;
type Overlap = Action["overlap"];
type Slot = NonNullable<LiveState["tools"]>[number];
type Answer = Pick<AssistantMessage, "content" | "timestamp">;

/** Entries a page of the feed holds at most, and how many pages a run's beginning may be away: a long one shows no counts. */
const PAGE = 100;
const PAGES = 5;

/** How long a change waits for others, in ms: these places are looked at in passing, and all of them are drawn at once. */
const CALM = 100;
const due = new Set<() => void>();

function soon(show: () => void) {
	if (due.size === 0)
		setTimeout(() => {
			requestAnimationFrame(() => {
				const all = [...due];
				due.clear();
				for (const each of all) each();
			});
		}, CALM);
	due.add(show);
}

class Follow {
	readonly #feed: Feed;
	readonly #transcript: ConversationTranscript;
	readonly #listeners = new Set<() => void>();
	readonly #session: SessionId;
	#items: readonly TranscriptItem[] = [];
	#live: LiveState | undefined;
	#run: LiveRun | undefined;
	#followers = 0;
	#pages = 0;
	#stop: (() => void) | undefined;
	#loading = false;

	constructor(feed: Feed, session: SessionId) {
		this.#feed = feed;
		this.#session = session;
		this.#transcript = new ConversationTranscript(
			async ({ minEntryId, maxEntryId, order = "descending" }, limit, context) => {
				const { items, more } = await feed.entries(
					{
						...(minEntryId === undefined ? {} : { minEntry: minEntryId }),
						...(maxEntryId === undefined ? {} : { maxEntry: maxEntryId }),
						order,
						limit,
					},
					context,
				);
				// Durable's entries, as Pi Roam's own transcript takes them: newest last, in the query's order there.
				const entries = items as EntryRecord[];
				return { items: order === "descending" ? entries.toReversed() : entries, ...(more ? { next: {} } : {}) };
			},
			{ pageSize: PAGE },
		);
	}

	readonly get = () => this.#run;
	readonly subscribe = (listener: () => void) => {
		this.#listeners.add(listener);
		return () => void this.#listeners.delete(listener);
	};

	/** Follows until the answer is called; the calls go through `overlap`, the first follower's. */
	follow(overlap: Overlap): () => void {
		if (this.#followers++ === 0) this.#start(overlap);
		return () => {
			if (--this.#followers === 0) this.#stop?.();
		};
	}

	#start(overlap: Overlap) {
		const abort = new AbortController();
		const show = () => {
			this.#show();
			this.#fill(overlap, abort.signal);
		};
		this.#pages = 0;
		this.#stop = () => {
			abort.abort();
			due.delete(show);
		};
		const take = (value: unknown) => {
			if (abort.signal.aborted || value === null) return;
			const view = value as ConversationView;
			this.#live = view.docs["pi.live"] as LiveState | undefined;
			this.#items = this.#transcript.merge(view).items;
			soon(show);
		};
		void overlap(async (context) => {
			const watch = await this.#feed.view.watch(withAbortSignal(abort.signal, context));
			if (abort.signal.aborted) return void watch.stop();
			abort.signal.addEventListener("abort", () => void watch.stop());
			take(watch.value);
			watch.start(async (call) => {
				if (call.kind === "value") take(call.value);
			});
		});
	}

	#show() {
		const next = runOf(this.#items, this.#live, this.#session);
		// Between two runs, and once it is over: what it did last.
		if (next === undefined) return;
		this.#run = next;
		for (const listener of this.#listeners) listener();
	}

	/** Loads what is missing of the run before the entries here, a page at a time. */
	#fill(overlap: Overlap, signal: AbortSignal) {
		if (this.#loading || this.#pages >= PAGES || signal.aborted) return;
		const first = this.#live?.run?.first;
		const at = first === undefined ? undefined : missingIn(this.#items, first);
		if (at === undefined) return;
		this.#loading = true;
		this.#pages++;
		void overlap(async (caller) => {
			const context = withAbortSignal(signal, caller);
			const { items } = await (at.kind === "gap"
				? this.#transcript.fillGap(at, context)
				: this.#transcript.loadEarlier(context));
			this.#items = items;
		}).then(({ kind }) => {
			this.#loading = false;
			if (kind !== "done" || signal.aborted) return;
			this.#show();
			this.#fill(overlap, signal);
		});
	}
}

/** By the feed's own view, one for as long as the page keeps the feed: who comes back finds what was here. */
const follows = new WeakMap<object, Follow>();

const NOTHING = [] as const;

/** The run of `conversation`, followed while `on`; what was seen of it last stays. */
export function useLiveRun(session: SessionId, conversation: ConversationKey, on: boolean): LiveRun | undefined {
	const hold = useHeld(AgentConversation, on ? { session, conversation } : undefined, NOTHING);
	const feed = hold.kind === "ready" ? hold.held.can.read : undefined;
	const { overlap } = useAction(feed);
	const run = useEffectEvent(overlap);
	let follow = feed && follows.get(feed.view);
	if (feed !== undefined && follow === undefined) {
		follow = new Follow(feed, session);
		follows.set(feed.view, follow);
	}
	useEffect(() => {
		return follow?.follow(run);
	}, [follow]);
	return useSyncExternalStore(follow?.subscribe ?? never, () => follow?.get());
}
const never = () => () => {};

/** The gap, or the start of what is loaded, that the run beginning with entry `first` reaches into. */
function missingIn(items: readonly TranscriptItem[], first: number) {
	for (let at = items.length - 1; at >= 0; at--) {
		const item = items[at]!;
		if (item.kind !== "entry") return item;
		if (item.entry.id <= first) return undefined;
	}
	return undefined;
}

function runOf(items: readonly TranscriptItem[], live: LiveState | undefined, session: SessionId): LiveRun | undefined {
	const run = live?.run;
	if (run === undefined) return undefined;
	const { first } = run;
	const entries = items.flatMap((item) =>
		item.kind === "entry" && (first === undefined || item.entry.id >= first) ? [item.entry] : [],
	);
	const results = new Map<string, EntryRecord>();
	for (const entry of entries) {
		const message = entry.model?.[0];
		if (message?.role === "toolResult") results.set(message.toolCallId, entry);
	}
	const slots = new Map((live?.tools ?? []).map((slot) => [slot.callId, slot]));
	const steps: RunStep[] = [];
	const answers = new Set<number>();
	for (const entry of entries) {
		const message = entry.model?.[0];
		if (message?.role !== "assistant") continue;
		answers.add(message.timestamp);
		steps.push(...stored(entry, message, results, slots, session));
	}
	const answer = live?.generation?.message as Answer | undefined;
	if (answer !== undefined && !answers.has(answer.timestamp)) steps.push(...written(answer, session));
	const counted = first !== undefined && missingIn(items, first) === undefined;
	return { working: true, steps, startedAt: undefined, endedAt: undefined, counted };
}

type Parts = readonly { readonly type: string; readonly thinking?: string; readonly text?: string }[];
const joined = (parts: Parts, of: "thinking" | "text") =>
	parts.flatMap((part) => (part.type === of && part[of] ? [part[of]] : [])).join("\n\n");

/** What an answer's line and its kinds of steps are read from; the output isn't shown here. */
const callOf = (
	{ id, name, arguments: args }: { readonly id: string; readonly name: string; readonly arguments: unknown },
	status: ToolCall["status"],
	session: SessionId,
): ToolCall => ({
	name,
	args: { kind: "object", value: args as JsonObject },
	status,
	session,
	toolCall: id,
	output: "",
	images: [],
	diagnostics: [],
});

const statusOf = (result: EntryRecord | undefined, slot: Slot | undefined): ToolCall["status"] => {
	if (result === undefined) {
		const status = slot?.status ?? "pending";
		return status === "sleeping" || status === "waiting" ? "parked" : status;
	}
	const message = result.model?.[0];
	return message?.role === "toolResult" && message.isError ? "error" : "done";
};

/** A stored answer's steps, the same objects while none of its calls changes. */
const kept = new WeakMap<EntryRecord, { readonly states: string; readonly steps: readonly RunStep[] }>();

function stored(
	entry: EntryRecord,
	{ content, timestamp }: Answer,
	results: ReadonlyMap<string, EntryRecord>,
	slots: ReadonlyMap<string, Slot>,
	session: SessionId,
): readonly RunStep[] {
	const calls = content.flatMap((part) => (part.type === "toolCall" ? [part] : []));
	const states = calls.map(({ id }) => statusOf(results.get(id), slots.get(id)));
	const before = kept.get(entry);
	if (before?.states === states.join()) return before.steps;
	const thinking = joined(content, "thinking");
	const text = joined(content, "text");
	const steps: RunStep[] = [
		...(thinking === ""
			? []
			: [{ kind: "thought", step: `t:${timestamp}`, text: thinking, streaming: false } as const]),
		...(text === "" ? [] : [{ kind: "note", step: `n:${timestamp}`, text, streaming: false } as const]),
		...calls.map((call, at) => ({
			kind: "call" as const,
			step: call.id,
			call: callOf(call, states[at]!, session),
			streaming: false,
		})),
	];
	kept.set(entry, { states: states.join(), steps });
	return steps;
}

/** The steps of the answer being written: its thinking, its words, its calls. */
function written({ content, timestamp }: Answer, session: SessionId): readonly RunStep[] {
	const last = content.at(-1)?.type;
	const thinking = joined(content, "thinking");
	const text = joined(content, "text");
	return [
		...(thinking === ""
			? []
			: [{ kind: "thought", step: `t:${timestamp}`, text: thinking, streaming: last === "thinking" } as const]),
		...(text === "" ? [] : [{ kind: "note", step: `n:${timestamp}`, text, streaming: last === "text" } as const]),
		...content.flatMap((part) =>
			part.type === "toolCall"
				? [{ kind: "call" as const, step: part.id, call: callOf(part, "pending", session), streaming: true }]
				: [],
		),
	];
}
