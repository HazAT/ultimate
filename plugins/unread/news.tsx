// What in the reader's Inbox is only to read (an automation's news, an agent's note), and marking a chat as read with its notes.
import {
	type Context,
	Request,
	type RequestId,
	RequestInbox,
	type SessionId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { useAction, useHeld, useHeldEach } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useRef, useState } from "react";
import { Todo } from "../ask/contract.ts";
import { isToRead } from "../automations/contract.web.ts";
import { TO_READ } from "../shared/questions.ts";
import { useMarked, useReadTo } from "./read.ts";

/** A card in the Inbox that is only to read; a note is said to be noted, any other seen. */
export type News = { readonly request: RequestId; readonly session: SessionId | undefined; readonly note: boolean };

const REVISION = ["revision"] as const;
/** The cards in the reader's Inbox that are only to read; `undefined` until they are known. */
export function useNews(): readonly News[] | undefined {
	const hold = useHeld(RequestInbox, {}, REVISION);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const revision = held?.data.revision;
	const { overlap } = useAction(held);
	const [news, setNews] = useState<readonly News[]>();
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new revision is what asks for the page again.
	useEffect(() => {
		if (held === undefined) return;
		let shown = true;
		void overlap((ctx) => held.plain.actionablePage({ limit: 100 }, ctx)).then((page) => {
			if (!shown || page.kind !== "done") return;
			const rows = page.value.rows.filter((row) => isToRead(row) || TO_READ.has(row.type));
			setNews(
				rows.map(({ request, type, conversation }) => ({
					request,
					session: conversation?.session,
					note: TO_READ.has(type),
				})),
			);
		});
		return () => {
			shown = false;
		};
	}, [held, revision, overlap]);
	return news;
}

const NOTHING = [] as const;
/** Says of one of them that its reader has seen it, or noted it. */
export function SeenNews({ news }: { readonly news: News }) {
	return news.note && news.session !== undefined ? (
		<Noted request={news.request} session={news.session} />
	) : (
		<Seen request={news.request} />
	);
}

function Seen({ request }: { readonly request: RequestId }) {
	const hold = useHeld(Request, { request }, NOTHING);
	const respond = hold.kind === "ready" ? hold.held.can.respond : undefined;
	const { overlap } = useAction(respond);
	useEffect(() => {
		if (respond !== undefined) void overlap((ctx) => respond.answer({ answer: { act: "seen" } }, ctx));
	}, [respond, overlap]);
	return null;
}

function Noted({ request, session }: { readonly request: RequestId; readonly session: SessionId }) {
	const hold = useHeld(Todo, { session, todo: request }, NOTHING);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const { overlap } = useAction(held);
	useEffect(() => {
		if (held !== undefined) void overlap((ctx) => held.plain.done({}, ctx));
	}, [held, overlap]);
	return null;
}

/**
 * Marks a chat as read for the reader, as if they had seen all of it: its marked answers, Pi Roam's read mark at its
 * newest answer, and the notes it left in their Inbox, as Noted. One function for the page's life.
 */
export function useReadChat(): (session: WorkspaceId, answeredAt: unknown, ctx: Context) => Promise<void> {
	const { marked, see } = useMarked();
	const readTo = useReadTo();
	const notes = (useNews() ?? NOTHING).flatMap(({ request, session, note }) =>
		note && session !== undefined ? [{ session, todo: request }] : [],
	);
	const todos = useHeldEach(Todo, notes, NOTHING);
	const latest = useRef({ marked, see, readTo, notes, todos });
	latest.current = { marked, see, readTo, notes, todos };
	return useCallback(async (session, answeredAt, ctx) => {
		const { marked, see, readTo, notes, todos } = latest.current;
		readTo(session, answeredAt);
		const noted = notes.flatMap((each, at) => {
			const todo = todos[at];
			return each.session === (session as string) && todo?.kind === "ready" ? [todo.held.plain.done({}, ctx)] : [];
		});
		const ids = (marked ?? []).filter((each) => each.session === (session as string)).map(({ id }) => id);
		await Promise.all([ids.length === 0 ? undefined : see(ids), ...noted]);
	}, []);
}
