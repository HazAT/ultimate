// For other plugins' server code: whose chat a session is, and what specialists keep apart from their files.
import { arr, method, nul, obj, SessionId, str, union, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { MovedMemory } from "../agent/contract.server.ts";
import { SpecialistId } from "./contract.ts";
import { specialistsPlugin } from "./plugin.ts";

/**
 * The specialist whose chat `session` is, by its name now, and the model people set for it (`null`: none); `null`: it is no
 * specialist's chat. Trusted: no caller is checked.
 */
export const ChatOwner = specialistsPlugin.local("chat-owner", {
	version: 2, // the model people set
	params: {},
	members: {
		of: method(
			obj({ session: SessionId }),
			union([
				obj({ project: WorkspaceId, id: SpecialistId, name: str(), model: union([ModelChoice, nul()]) }),
				nul(),
			]),
		),
	},
});

/** What a specialist keeps apart from its file, which goes along with the repository: its memories and the model people set. */
export const MovedSpecialist = obj({
	id: SpecialistId,
	memories: arr(MovedMemory),
	model: union([ModelChoice, nul()]),
});

/** For `ultimate.move`: a project's specialists' memories and models, out of this Pi and into another. Trusted: no caller is checked. */
export const SpecialistsMove = specialistsPlugin.local("move", {
	version: 1,
	params: {},
	members: {
		/** Every specialist of `project` that remembers something or has a model set. */
		export: method(obj({ project: WorkspaceId }), arr(MovedSpecialist)),
		/**
		 * Adds each one's memories whose slug it has none of, all of one specialist's or none, and sets its model where none
		 * is set; what is there stays. The same again changes nothing. Answers what it did, a line each.
		 */
		import: method(obj({ project: WorkspaceId, specialists: arr(MovedSpecialist) }), arr(str())),
	},
});
