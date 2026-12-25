// A session's agents, asked on the server.
import { type Ctx, idOf, type PiRoamPrincipal, type SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import { nearest } from "./things.ts";

/** The agents of `session`. */
export async function agentsOf(session: SessionId, root: Ctx<PiRoamPrincipal>) {
	const row = await nearest(session, AgentKind.name, "", root);
	const thing = row && idOf(AgentKind, row);
	return thing && root.get(AgentKind.contract, { workspace: session, thing });
}

/** The main conversation of `session`. */
export const mainOf = async (session: SessionId, root: Ctx<PiRoamPrincipal>): Promise<ConversationKey | undefined> =>
	(await agentsOf(session, root))?.main.value ?? undefined;
