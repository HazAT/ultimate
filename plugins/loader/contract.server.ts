// For other plugins' server code: which project's repository holds Ultimate's own plugins on this Pi. Trusted: no caller is
// checked here.
import { method, nul, obj, union, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { loaderPlugin } from "./plugin.ts";

export const Builder = loaderPlugin.local("builder", {
	version: 1,
	params: {},
	/** `null`: Ultimate's plugins run from no project's repository here, as in an installed Ultimate. */
	members: { read: method(obj({}), union([WorkspaceId, nul()])) },
});
