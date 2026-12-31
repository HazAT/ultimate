// What the plugin's server parts ask each other.
import { method, obj } from "@earendil-works/pi-roam/v1";
import { ArchiveId } from "./contract.ts";
import { movePlugin } from "./plugin.ts";

/** An archive's own file: made, so that what is in it counts from now on; or removed with its thing. */
export const ArchiveFiles = movePlugin.local("archive-files", {
	version: 1,
	params: { archive: ArchiveId },
	members: { filled: method(obj({})), remove: method(obj({})) },
});
