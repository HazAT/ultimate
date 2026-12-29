// For other plugins' server code: whose chat a session is.
import { method, nul, obj, SessionId, str, union, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SpecialistId } from "./contract.ts";
import { specialistsPlugin } from "./plugin.ts";

/** The specialist whose chat `session` is, by its name now; `null`: it is no specialist's chat. Trusted: no caller is checked. */
export const ChatOwner = specialistsPlugin.local("chat-owner", {
	version: 1,
	params: {},
	members: {
		of: method(
			obj({ session: SessionId }),
			union([obj({ project: WorkspaceId, id: SpecialistId, name: str() }), nul()]),
		),
	},
});
