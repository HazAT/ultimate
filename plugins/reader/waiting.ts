// What a reader must not miss while the shell is hidden.
import { RequestInbox, type SessionId } from "@earendil-works/pi-roam/v1";
import { PageConnection, useAction, useHeld, useRegistry, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { INBOX_ONLY, TO_READ } from "../shared/questions.ts";

export type WaitingFor =
	| { readonly kind: "offline" }
	/** `entry`: where its card stands in the conversation, if it does. */
	| { readonly kind: "question"; readonly entry: string | undefined }
	| { readonly kind: "failed" };

const ACTIVITY = ["activity"] as const;

export function useWaiting(session: SessionId): WaitingFor | undefined {
	const connection = useRegistry(PageConnection);
	const question = useQuestion(session);
	const hold = useWorkspace(session, ACTIVITY);
	if (connection !== undefined && connection !== "connected") return { kind: "offline" };
	if (question !== undefined) return question;
	if (hold.kind === "ready" && hold.held.data.activity.attention === "failed") return { kind: "failed" };
	return undefined;
}

const REVISION = ["revision"] as const;

/** The newest question or approval `session`'s agents wait for this person with. */
function useQuestion(session: SessionId): WaitingFor | undefined {
	const hold = useHeld(RequestInbox, {}, REVISION);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const revision = held?.data.revision;
	const { overlap } = useAction(held);
	const [question, setQuestion] = useState<WaitingFor>();
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new revision is what asks for the page again.
	useEffect(() => {
		if (held === undefined) return;
		let shown = true;
		void overlap((ctx) => held.plain.actionablePage({ limit: 100 }, ctx)).then((reply) => {
			if (!shown || reply.kind !== "done") return;
			// Newest first.
			const newest = reply.value.rows.find(
				({ conversation, type }) =>
					conversation?.session === session && !INBOX_ONLY.has(type) && !TO_READ.has(type),
			);
			setQuestion(newest && { kind: "question", entry: newest.conversation?.entry });
		});
		return () => {
			shown = false;
		};
	}, [held, revision, overlap, session]);
	return question;
}
