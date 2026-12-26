// Raising a request of Pi Roam's as a session's agents.
import {
	type Ctx,
	type JsonValue,
	type PersonId,
	type PiRoamPrincipal,
	type RequestId,
	type SessionId,
	SessionRequestWrites,
} from "@earendil-works/pi-roam/v1";
import type { ServerRuntime } from "@earendil-works/pi-roam/v1/server";

type Asked = {
	readonly session: SessionId;
	/** With `call`, a number in digits, what makes it the same request when it is raised again. */
	readonly by: string;
	readonly call: string;
	readonly type: string;
	readonly input: JsonValue;
	readonly to: PersonId[] | undefined;
};

/**
 * Asks in the name of `session`'s agents, whose own requests can be withdrawn. Pi Roam puts a card of its own into the
 * conversation such a request comes from, readable only to those asked: so this one names a conversation that isn't there
 * (no session gets to ids this large). The same `by` and `call` again answer the same request.
 */
export function raise(
	{ session, by, call, type, input, to }: Asked,
	host: ServerRuntime["host"],
	root: Ctx<PiRoamPrincipal>,
): Promise<{ request: RequestId }> {
	return host.root(
		async (as) =>
			(await as.get(SessionRequestWrites, { session })).raise(
				{
					type,
					input,
					why: "",
					origin: { conversation: NOWHERE, toolCall: by },
					invocation: call,
					...(to === undefined ? {} : { to }),
				},
				as,
			),
		root,
		{ principal: { kind: "worker", session } },
	);
}
/** A conversation, or a call, that no session has. */
export const NOWHERE = "9000000000000000";
