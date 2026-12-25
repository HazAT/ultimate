// What the lander's page asks beside the repository itself: the lines each landing brought.
import { arr, int, method, obj, Server, str, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { RepositoryId } from "./contract.ts";
import { branchesPlugin } from "./plugin.ts";

/** A contract of its own: a new version of the repository's would also reach the sessions' agents, which need none of it. */
export const LandedLines = branchesPlugin.remote("landed-lines", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/** Of the landings the caller sees there, by the commit each landed as; one git can't tell of is left out. */
		of: method(
			obj({ workspace: WorkspaceId, repository: RepositoryId }),
			arr(obj({ landed: str(), added: int(), removed: int() })),
		),
	},
});
