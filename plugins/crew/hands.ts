// Who had a hand in what stands in a session's chats, as its entries say it. Data only, for every host.
import {
	arr,
	bool,
	int,
	method,
	obj,
	opt,
	PersonId,
	type RequestId,
	Session,
	SessionId,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey, drawnInput, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { type ChatData, ChatEntry } from "@earendil-works/pi-roam/v1/sessions";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { type TodoEndData, TodoEndEntry } from "../ask/contract.ts";
import { Fired, type FiredData } from "../automations/contract.ts";
import { type BranchNews, NewsEntry, NoteEntry } from "../branches/contract.ts";
import { type NoteData, ThreadNote } from "../threads/contract.ts";
import { crewPlugin } from "./plugin.ts";

/** Pi Roam's entry with the answer to an agent's question. It names the request, whose record says who answered. */
export const REPLY = "pi.things.reply";

export const Hands = obj({
	people: arr(PersonId),
	/** The sessions whose agents or branches it heard from. */
	sessions: arr(SessionId),
	/** Its own conversations it heard from: helpers and threads. */
	conversations: arr(ConversationKey),
	/** Questions of Pi Roam's own that were settled: their records say by whom. */
	requests: arr(str<RequestId>()),
	/** It is a branch's, whose task another session's agent wrote. */
	isBranch: bool(),
	/** A private branch left it a note, which doesn't say which one. */
	isUnclear: bool(),
});
export type Hands = Static<typeof Hands>;

export const HandsIn = crewPlugin.remote("hands-in", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		/**
		 * Of all that was ever written in the session, or only in the conversations `of` and in the helpers beside conversation
		 * `reader` that were at work since entry `since`: it may have waited for any of them.
		 */
		read: method(obj({ only: opt(obj({ of: arr(ConversationKey), reader: ConversationKey, since: int() })) }), Hands),
	},
});

/** The same while it is gathered. */
export class Gathered {
	readonly people = new Set<PersonId>();
	readonly sessions = new Set<SessionId>();
	readonly conversations = new Set<ConversationKey>();
	readonly requests = new Set<RequestId>();
	isBranch = false;
	isUnclear = false;

	add(entry: Pick<EntryRecord, "kind" | "data">): void {
		const author = inputAuthor(entry);
		const data: unknown = drawnInput(entry)?.data;
		if (author?.kind === "person") this.people.add(author.person);
		if (author?.kind === "agent") this.sessions.add(author.session);
		if (author?.kind === "subagent" || author?.kind === "conversation") this.conversations.add(author.conversation);
		if (entry.kind === ChatEntry.kind) this.people.add((entry.data as unknown as ChatData).author.person);
		if (entry.kind === REPLY) this.requests.add((entry.data as { request: RequestId }).request);
		if (entry.kind === ThreadNote.kind) this.conversations.add((data as NoteData).conversation);
		if (entry.kind === TodoEndEntry.kind) {
			const { state } = data as TodoEndData;
			if ("person" in state) this.people.add(state.person);
		}
		if (entry.kind === Fired.kind) {
			const { person, also = [] } = data as FiredData;
			for (const each of [person, ...also]) if (each !== null) this.people.add(each);
		}
		if (entry.kind === NewsEntry.kind || entry.kind === NoteEntry.kind) {
			const news = data as BranchNews;
			if (news.kind === "task") this.isBranch = true;
			if (news.kind === "note" && news.session === "") this.isUnclear = true;
			if ("session" in news && news.session !== "") this.sessions.add(news.session as SessionId);
		}
	}

	join(other: Gathered): void {
		for (const each of other.people) this.people.add(each);
		for (const each of other.sessions) this.sessions.add(each);
		for (const each of other.conversations) this.conversations.add(each);
		for (const each of other.requests) this.requests.add(each);
		this.isBranch ||= other.isBranch;
		this.isUnclear ||= other.isUnclear;
	}

	get hands(): Hands {
		const { people, sessions, conversations, requests, isBranch, isUnclear } = this;
		return {
			people: [...people],
			sessions: [...sessions],
			conversations: [...conversations],
			requests: [...requests],
			isBranch,
			isUnclear,
		};
	}
}

/** Who had a hand in `entries`. */
export function handsOf(entries: readonly Pick<EntryRecord, "kind" | "data">[]): Hands {
	const gathered = new Gathered();
	for (const entry of entries) gathered.add(entry);
	return gathered.hands;
}
