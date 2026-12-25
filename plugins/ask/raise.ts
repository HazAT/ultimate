// Raising one of our requests as a session's agents, and whom Pi Roam then lets answer it.
import {
	type Ctx,
	type JsonValue,
	type PersonId,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	Request,
	type RequestId,
	type SessionId,
	SessionRequestWrites,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { People, RolePersons, type ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { ASK } from "./contract.ts";

type Root = Ctx<PiRoamPrincipal>;
type Host = ServerRuntime["host"];

/**
 * Asks in the name of `session`'s agents, whose own requests can be withdrawn. Pi Roam puts a card of its own into the
 * conversation such a request comes from, readable only to those asked: so this one names a conversation that isn't there
 * (no session gets to ids this large). The same `call` again answers the same request.
 */
export function raise(
	{
		session,
		call,
		type,
		input,
		to,
	}: { session: SessionId; call: string; type: string; input: JsonValue; to: PersonId[] | undefined },
	host: Host,
	root: Root,
): Promise<{ request: RequestId }> {
	return host.root(
		async (as) =>
			(await as.get(SessionRequestWrites, { session })).raise(
				{
					type,
					input,
					why: "",
					origin: { conversation: NOWHERE, toolCall: ASK },
					invocation: call,
					...(to === undefined ? {} : { to }),
				},
				as,
			),
		root,
		{ principal: { kind: "worker", session } },
	);
}
const NOWHERE = "9000000000000000";

/** Those Pi Roam lets answer `request`: it chose them as it was raised. */
export async function askedBy(
	request: RequestId,
	host: Host,
	root: Root,
): Promise<{ person: PersonId; name: string }[]> {
	const { persons } = await root.get(RolePersons, { workspace: PI_WORKSPACE });
	const people = await root.get(People, {});
	const asked: { person: PersonId; name: string }[] = [];
	for (const person of persons.value) {
		const name = (await people.named({ person }, root))?.name;
		if (name === undefined) continue;
		const mayAnswer = await host
			.root(async (as) => withTicks(await as.get(Request, { request }), "respond") !== undefined, root, {
				principal: { kind: "person", person, name },
			})
			.catch(() => false);
		if (mayAnswer) asked.push({ person, name });
	}
	return asked;
}
