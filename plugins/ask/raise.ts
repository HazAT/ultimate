// Whom Pi Roam lets answer one of our requests.
import {
	type Ctx,
	isChordError,
	type PersonId,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	Request,
	type RequestId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { People, RolePersons, type ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { ignoring } from "../shared/errors.ts";

type Root = Ctx<PiRoamPrincipal>;
type Host = ServerRuntime["host"];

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
			// Whom it isn't for may not read it.
			.catch(ignoring((error) => isChordError(error, "forbidden") || isChordError(error, "gone")));
		if (mayAnswer) asked.push({ person, name });
	}
	return asked;
}
