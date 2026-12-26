// Whether a session's agents wait for people.
import { type Ctx, type PiRoamPrincipal, type SessionId, SessionRequests } from "@earendil-works/pi-roam/v1";
import type { ServerRuntime } from "@earendil-works/pi-roam/v1/server";

/**
 * The types of requests no agent waits for: what an automation tells or asks people by itself, and what it has them run
 * (`ultimate.ask`). They stand in the Inbox alone, not in the chat of the session that Pi Roam names with them.
 */
export const INBOX_ONLY: ReadonlySet<string> = new Set(["ultimate.automations.report", "ultimate.ask.plugin-run"]);

/** The types of requests in a chat that nobody waits for: a note of an agent's, only for people to read or do (`ultimate.ask`). */
export const TO_READ: ReadonlySet<string> = new Set(["ultimate.ask.note"]);

/** Whether `session`'s agents asked people something that is still open, requests of the types `but` aside. */
export function asksPeople(
	session: SessionId,
	host: ServerRuntime["host"],
	ctx: Ctx<PiRoamPrincipal>,
	...but: readonly string[]
): Promise<boolean> {
	return host.root(
		async (as) => {
			const requests = await as.get(SessionRequests, { session });
			for (let after: string | undefined; ; ) {
				const page = await requests.page({ closed: false, limit: 100, ...(after && { after }) }, as);
				if (page.rows.some(({ type }) => !but.includes(type) && !INBOX_ONLY.has(type) && !TO_READ.has(type)))
					return true;
				if (page.next === undefined) return false;
				after = page.next;
			}
		},
		ctx,
		{ principal: { kind: "worker", session } },
	);
}
