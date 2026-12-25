// Whether a session's agents wait for people.
import { type Ctx, type PiRoamPrincipal, type SessionId, SessionRequests } from "@earendil-works/pi-roam/v1";
import type { ServerRuntime } from "@earendil-works/pi-roam/v1/server";

/** Whether `session`'s agents asked people something that is still open, requests of the types `but` aside. */
export function asksPeople(
	session: SessionId,
	host: ServerRuntime["host"],
	ctx: Ctx<PiRoamPrincipal>,
	...but: readonly string[]
): Promise<boolean> {
	return host.root(
		async (as) => {
			const page = await (await as.get(SessionRequests, { session })).page({ closed: false, limit: 100 }, as);
			return page.rows.some(({ type }) => !but.includes(type));
		},
		ctx,
		{ principal: { kind: "worker", session } },
	);
}
