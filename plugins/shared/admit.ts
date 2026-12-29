// Who may hold what the server serves about a session: its own agents, its own worker, or people with a right on it.
import {
	type AdmitSelf,
	allow,
	callerKeyOf,
	constant,
	deny,
	type PiRoamPrincipal,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import { givesTo, SessionAccess } from "@earendil-works/pi-roam/v1/server";

type OfSession = { readonly session: SessionId };

const REFUSED = deny("a session's own agents only");
const ADMITTED = allow({});

/** Lets in `session`'s own worker while its agents are present there. */
export function ownWorker({ session }: OfSession, principal: PiRoamPrincipal, self: AdmitSelf) {
	if (principal.kind !== "worker" || principal.session !== session) return constant(REFUSED);
	return self.derive([givesTo(self, session, { kind: "agent", session })], ([given]) =>
		Object.hasOwn(given, session) ? ADMITTED : REFUSED,
	);
}

/** Lets in `session`'s own worker alone; anybody else is told `why` not. */
export function workerOnly(why: string) {
	const refused = deny(why);
	return ({ session }: OfSession, principal: PiRoamPrincipal) =>
		constant(principal.kind === "worker" && principal.session === session ? ADMITTED : refused);
}

/** Lets in the people who have `tick` on `session`, for as long as they have it; anybody else is told `why` not. */
export function peopleWith(tick: string, why: string) {
	const refused = deny(why);
	return ({ session }: OfSession, principal: PiRoamPrincipal, self: AdmitSelf) => {
		if (principal.kind !== "person") return constant(refused);
		const { answer } = self.get(SessionAccess, { session, callerKey: callerKeyOf(principal) });
		return self.derive([answer], ([given]) => (given?.ticks.includes(tick) ? ADMITTED : refused));
	};
}
