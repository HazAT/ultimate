// Who may hold what the server serves a session's own agents.
import {
	type AdmitSelf,
	allow,
	constant,
	deny,
	type PiRoamPrincipal,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import { givesTo } from "@earendil-works/pi-roam/v1/server";

const REFUSED = deny("crew: a session's own agents only");
const ADMITTED = allow({});

/** Lets in `session`'s own worker while its agents are present there. */
export function ownWorker({ session }: { readonly session: SessionId }, principal: PiRoamPrincipal, self: AdmitSelf) {
	if (principal.kind !== "worker" || principal.session !== session) return constant(REFUSED);
	return self.derive([givesTo(self, session, { kind: "agent", session })], ([given]) =>
		Object.hasOwn(given, session) ? ADMITTED : REFUSED,
	);
}
